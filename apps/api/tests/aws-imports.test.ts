import assert from "node:assert/strict";
import { test } from "node:test";

import { createApp } from "../src/app.js";
import { registerAwsImportRoutes } from "../src/routes/aws-imports.js";
import type {
  AwsImportDependencies,
  AwsImportRecord,
} from "../src/aws/aws-import-adapters.js";

const EVENT_ID = "20000000-0000-4000-8000-000000000201";
const IMPORT_ID = "90000000-0000-4000-8000-000000000201";
const OWNER_SUB = "cognito-owner-sub-201";
const OTHER_SUB = "cognito-other-sub-201";

const ownerEnv = {
  event: {
    requestContext: {
      authorizer: { jwt: { claims: { sub: OWNER_SUB } } },
    },
  },
};
const otherEnv = {
  event: {
    requestContext: {
      authorizer: { jwt: { claims: { sub: OTHER_SUB } } },
    },
  },
};

type Stored = Record<string, unknown> & {
  PK: string;
  SK: string;
  data?: AwsImportRecord;
};

function createHarness() {
  const records = new Map<string, Stored>();
  const uploadedUrls: Array<{ key: string; contentLength: number }> = [];
  let resultBody = JSON.stringify({
    schemaVersion: "1.0",
    importId: IMPORT_ID,
    eventId: EVENT_ID,
    status: "completed",
    counts: {
      totalRows: 2,
      imported: 2,
      skippedDuplicates: 0,
      invalid: 0,
      warnings: 0,
    },
    rows: [
      { rowNumber: 2, status: "imported", errors: [], warnings: [] },
      { rowNumber: 3, status: "imported", errors: [], warnings: [] },
    ],
    processedAt: "2026-12-20T00:00:00.000Z",
  });

  const dependencies: AwsImportDependencies = {
    tableName: "test-table",
    bucketName: "test-bucket",
    uploadUrlTtlSeconds: 600,
    getItem: async <T extends Record<string, unknown>>(PK: string, SK: string) =>
      (records.get(PK + "|" + SK) as T | undefined) ?? null,
    putItem: async (item: Record<string, unknown>) => {
      const storageKey = String(item.PK) + "|" + String(item.SK);
      if (records.has(storageKey)) return false;
      records.set(storageKey, structuredClone(item) as Stored);
      return true;
    },
    createUploadUrl: async (key: string, contentLength: number) => {
      uploadedUrls.push({ key, contentLength });
      return "https://uploads.example.test/" + encodeURIComponent(key) + "?signature=fake";
    },
    getResult: async () => resultBody,
    now: () => new Date("2026-12-20T00:00:00.000Z"),
    newId: () => IMPORT_ID,
  };

  records.set("EVENT#" + EVENT_ID + "|META", {
    PK: "EVENT#" + EVENT_ID,
    SK: "META",
    entityType: "EVENT",
    id: EVENT_ID,
    ownerCognitoSub: OWNER_SUB,
    status: "draft",
    venueId: "30000000-0000-4000-8000-000000000201",
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
  });

  const app = createApp((api) => registerAwsImportRoutes(api, dependencies));
  return { app, records, uploadedUrls, setResult: (value: string) => { resultBody = value; } };
}

function requestBody(overrides: Record<string, unknown> = {}) {
  return {
    fileName: "guests.csv",
    sizeBytes: 4096,
    headers: ["Full name", "Age group", "Family group", "Relationship to couple", "Dietary preference"],
    columnMapping: ["fullName", "ageGroup", "familyGroupId", "relationshipToCouple", "dietaryPreference"],
    skipDuplicates: true,
    ...overrides,
  };
}

test("owner can create an import and receives a short-lived content-type-bound S3 PUT URL", async () => {
  const { app, records, uploadedUrls } = createHarness();
  const response = await app.request(
    "/events/" + EVENT_ID + "/imports",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody()),
    },
    ownerEnv,
  );

  assert.equal(response.status, 201);
  const payload = await response.json() as {
    importId: string;
    status: string;
    statusUrl: string;
    upload: { method: string; url: string; headers: Record<string, string>; expiresAt: string };
  };
  assert.equal(payload.importId, IMPORT_ID);
  assert.equal(payload.status, "pending_upload");
  assert.equal(payload.upload.method, "PUT");
  assert.match(payload.upload.url, /^https:\/\/uploads\.example\.test\//);
  assert.equal(payload.upload.headers["Content-Type"], "text/csv");
  assert.equal(payload.upload.headers["x-amz-tagging"], "shaadise-kind=guest-import-upload");
  assert.equal(uploadedUrls[0].contentLength, 4096);
  assert.equal(uploadedUrls[0].key, "events/" + EVENT_ID + "/imports/" + IMPORT_ID + "/upload.csv");

  const stored = records.get("EVENT#" + EVENT_ID + "|IMPORT#" + IMPORT_ID);
  assert.ok(stored);
  assert.equal(stored.entityType, "IMPORT");
  assert.equal(stored.data?.status, "pending_upload");
  assert.equal(stored.data?.declaredSizeBytes, 4096);
});

test("import creation is owner-only and requires valid event access", async () => {
  const { app } = createHarness();
  const denied = await app.request(
    "/events/" + EVENT_ID + "/imports",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody()),
    },
    otherEnv,
  );
  assert.equal(denied.status, 403);

  const anonymous = await app.request(
    "/events/" + EVENT_ID + "/imports",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody()),
    },
  );
  assert.equal(anonymous.status, 401);
});

test("import creation rejects oversized files and malformed column mappings", async () => {
  const { app } = createHarness();
  const oversized = await app.request(
    "/events/" + EVENT_ID + "/imports",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody({ sizeBytes: 2 * 1024 * 1024 + 1 })),
    },
    ownerEnv,
  );
  assert.equal(oversized.status, 413);

  const invalidMapping = await app.request(
    "/events/" + EVENT_ID + "/imports",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody({ columnMapping: ["fullName", "age", "familyGroupId", "relationshipToCouple", "dietaryPreference"] })),
    },
    ownerEnv,
  );
  assert.equal(invalidMapping.status, 400);
});

test("Idempotency-Key returns the same import for a repeated identical request", async () => {
  const { app, uploadedUrls } = createHarness();
  const makeRequest = () => app.request(
    "/events/" + EVENT_ID + "/imports",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "Idempotency-Key": "wedding-guests-import-001",
      },
      body: JSON.stringify(requestBody()),
    },
    ownerEnv,
  );

  const first = await makeRequest();
  const second = await makeRequest();
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  const firstPayload = await first.json() as { importId: string };
  const secondPayload = await second.json() as { importId: string };
  assert.equal(firstPayload.importId, secondPayload.importId);
  assert.equal(uploadedUrls.length, 2);
});

test("owner can retrieve import status and row-level S3 results", async () => {
  const { app, records } = createHarness();
  const created = await app.request(
    "/events/" + EVENT_ID + "/imports",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody()),
    },
    ownerEnv,
  );
  assert.equal(created.status, 201);

  const stored = records.get("EVENT#" + EVENT_ID + "|IMPORT#" + IMPORT_ID);
  assert.ok(stored?.data);
  stored.data.status = "completed";
  stored.data.counts = {
    totalRows: 2,
    imported: 2,
    skippedDuplicates: 0,
    invalid: 0,
    warnings: 0,
  };

  const status = await app.request(
    "/events/" + EVENT_ID + "/imports/" + IMPORT_ID,
    {},
    ownerEnv,
  );
  assert.equal(status.status, 200);
  const payload = await status.json() as {
    status: string;
    result: { rows: Array<{ status: string }> };
  };
  assert.equal(payload.status, "completed");
  assert.equal(payload.result.rows.length, 2);
  assert.equal(payload.result.rows[0].status, "imported");
});
