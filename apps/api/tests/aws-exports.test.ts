import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { registerAwsExportRoutes } from "../src/routes/aws-exports.js";
import type {
  AwsExportDependencies,
  AwsExportCondition,
  AwsExportKey,
  AwsExportHead,
} from "../src/aws/aws-export-adapters.js";

const EVENT_ID = "20000000-0000-4000-8000-000000000401";
const VENUE_ID = "30000000-0000-4000-8000-000000000401";
const GUEST_A = "10000000-0000-4000-8000-000000000401";
const GUEST_B = "10000000-0000-4000-8000-000000000402";
const TABLE_ID = "50000000-0000-4000-8000-000000000401";
const CHAIR_A = "60000000-0000-4000-8000-000000000401";
const CHAIR_B = "60000000-0000-4000-8000-000000000402";
const REVISION_ID = "90000000-0000-4000-8000-000000000401";
const DRAFT_ID = "90000000-0000-4000-8000-000000000402";
const EXPORT_ID = "a0000000-0000-4000-8000-000000000401";
const OWNER_SUB = "export-owner";
const COORDINATOR_SUB = "export-coordinator";
const OTHER_SUB = "not-an-export-member";
const ownerEnv = { event: { requestContext: { authorizer: { jwt: { claims: { sub: OWNER_SUB } } } } } };
const coordinatorEnv = {
  event: {
    requestContext: {
      authorizer: {
        jwt: { claims: { sub: COORDINATOR_SUB } },
      },
    },
  },
};
const otherEnv = {
  event: {
    requestContext: {
      authorizer: {
        jwt: { claims: { sub: OTHER_SUB } },
      },
    },
  },
};

type Stored = Record<string, unknown> & { PK: string; SK: string; entityType: string; data?: Record<string, any> };
const key = (PK: string, SK: string) => PK + "|" + SK;

function setup() {
  const records = new Map<string, Stored>();
  const uploaded = new Map<string, AwsExportHead>();
  let idCalls = 0;
  let lastDownloadVersionId: string | undefined;
  const deps: AwsExportDependencies = {
    tableName: "shaadise-test-table",
    bucketName: "shaadise-test-bucket",
    uploadUrlTtlSeconds: 600,
    downloadUrlTtlSeconds: 300,
    getItem: async <T extends Record<string, unknown>>(PK: string, SK: string) =>
      (records.get(key(PK, SK)) as T | undefined) ?? null,
    queryItems: async <T extends Record<string, unknown>>(PK: string, prefix: string, limit: number, cursor?: AwsExportKey) => {
      const all = [...records.values()].filter((row) => row.PK === PK && row.SK.startsWith(prefix)).sort((a, b) => a.SK.localeCompare(b.SK));
      const start = cursor ? all.findIndex((row) => row.SK === cursor.SK) + 1 : 0;
      const items = all.slice(Math.max(0, start), Math.max(0, start) + limit);
      return {
        items: items as T[],
        ...(start + limit < all.length && items.length ? { lastEvaluatedKey: { PK, SK: items[items.length - 1].SK } } : {}),
      };
    },
    putItem: async (item: Record<string, unknown>, condition: AwsExportCondition) => {
      const recordKey = key(String(item.PK), String(item.SK));
      const existing = records.get(recordKey);
      if (condition.kind === "absent" && existing) return false;
      if (condition.kind === "version" && existing?.data?.version !== condition.expected) return false;
      records.set(recordKey, structuredClone(item) as Stored);
      return true;
    },
    createUploadUrl: async (args) => "https://uploads.example/" + args.key + "?signed=1",
    headObject: async (objectKey) => uploaded.get(objectKey) ?? null,
    createDownloadUrl: async (objectKey, mime, fileName, versionId) => {
      lastDownloadVersionId = versionId;
      return "https://downloads.example/" + encodeURIComponent(objectKey) + "?type=" + encodeURIComponent(mime) + "&name=" + encodeURIComponent(fileName);
    },
    now: () => new Date("2026-12-20T10:00:00.000Z"),
    newId: () => {
      idCalls += 1;
      return idCalls === 1 ? EXPORT_ID : "a0000000-0000-4000-8000-" + String(401 + idCalls).padStart(12, "0");
    },
  };
  records.set(key("EVENT#" + EVENT_ID, "META"), {
    PK: "EVENT#" + EVENT_ID, SK: "META", entityType: "EVENT",
    id: EVENT_ID, ownerCognitoSub: OWNER_SUB, venueId: VENUE_ID, name: "Aarav & Ananya", status: "active",
  });
  records.set(key("EVENT#" + EVENT_ID, "MEMBER#" + COORDINATOR_SUB), {
    PK: "EVENT#" + EVENT_ID, SK: "MEMBER#" + COORDINATOR_SUB, entityType: "MEMBERSHIP",
    role: "coordinator", status: "active",
  });
  for (const [id, fullName, status] of [
    [GUEST_A, "Aarav Sharma", "active"],
    [GUEST_B, "Meera Sharma", "active"],
  ]) {
    records.set(key("EVENT#" + EVENT_ID, "GUEST#" + id), {
      PK: "EVENT#" + EVENT_ID, SK: "GUEST#" + id, entityType: "GUEST",
      data: { id, eventId: EVENT_ID, fullName, familyGroupId: "Sharma", status, dietaryPreference: "jain", notes: "Private" },
    });
  }
  records.set(key("EVENT#" + EVENT_ID, "VENUE#" + VENUE_ID), {
    PK: "EVENT#" + EVENT_ID, SK: "VENUE#" + VENUE_ID, entityType: "VENUE",
    data: {
      id: VENUE_ID, eventId: EVENT_ID, name: "Grand Hall", geometryVersion: 1,
      dimensions: { width: 30, height: 20, unit: "meters" },
      objects: [{ id: "entrance-private-id", type: "entrance", label: "Main entrance", position: { x: 10, y: 0 }, dimensions: { width: 2, height: 1 }, rotationDegrees: 0 }],
      tables: [{
        id: TABLE_ID, label: "Table 1", shape: "round", capacity: 2, locked: false,
        position: { x: 10, y: 10 }, dimensions: { width: 2, height: 2 }, rotationDegrees: 0,
        chairs: [
          { id: CHAIR_A, position: { x: 9, y: 10 }, locked: false },
          { id: CHAIR_B, position: { x: 11, y: 10 }, locked: false },
        ],
      }],
    },
  });
  const state = {
    eventId: EVENT_ID, activeDraftRevisionId: DRAFT_ID, activeDraftRevisionKey: "REVISION#000002#" + DRAFT_ID,
    currentPublishedRevisionId: REVISION_ID, currentPublishedRevisionKey: "REVISION#000001#" + REVISION_ID,
    nextRevisionNumber: 3, version: 3,
  };
  records.set(key("EVENT#" + EVENT_ID, "SEATING#STATE"), {
    PK: "EVENT#" + EVENT_ID, SK: "SEATING#STATE", entityType: "SEATING_STATE", data: state,
  });
  records.set(key("EVENT#" + EVENT_ID, state.currentPublishedRevisionKey), {
    PK: "EVENT#" + EVENT_ID, SK: state.currentPublishedRevisionKey, entityType: "PLAN_REVISION",
    data: {
      id: REVISION_ID, eventId: EVENT_ID, revisionNumber: 1, status: "published",
      venueGeometryVersion: 1, version: 3, assignmentCount: 2, publishedAt: "2026-12-19T10:00:00.000Z",
    },
  });
  records.set(key("EVENT#" + EVENT_ID, state.activeDraftRevisionKey), {
    PK: "EVENT#" + EVENT_ID, SK: state.activeDraftRevisionKey, entityType: "PLAN_REVISION",
    data: {
      id: DRAFT_ID, eventId: EVENT_ID, revisionNumber: 2, status: "draft",
      venueGeometryVersion: 1, version: 4, assignmentCount: 1,
    },
  });
  for (const [revisionId, prefix, rows] of [
    [REVISION_ID, "ASSIGNMENT#", [
      { guestId: GUEST_A, tableId: TABLE_ID, chairId: CHAIR_A },
      { guestId: GUEST_B, tableId: TABLE_ID, chairId: CHAIR_B },
    ]],
    [DRAFT_ID, "ASSIGNMENT#DRAFT#", [
      { guestId: GUEST_A, tableId: TABLE_ID, chairId: CHAIR_A },
    ]],
  ] as const) {
    for (const row of rows) {
      const sortKey = prefix + revisionId + "#" + row.guestId;
      records.set(key("EVENT#" + EVENT_ID, sortKey), {
        PK: "EVENT#" + EVENT_ID, SK: sortKey, entityType: "SEATING_ASSIGNMENT",
        data: { ...row, locked: false, source: "manual" },
      });
    }
  }
  const app = createApp((api) => registerAwsExportRoutes(api, deps));
  return { app, records, uploaded, getLastDownloadVersionId: () => lastDownloadVersionId };
}

async function requestJson(app: ReturnType<typeof createApp>, path: string, method: string, body?: unknown, env = ownerEnv) {
  const response = await app.request("http://localhost" + path, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  }, env);
  return { response, body: await response.json() as Record<string, any> };
}

const sourceQuery = "?source=published";
const createBody = {
  sourceType: "published",
  revisionId: REVISION_ID,
  revisionVersion: 3,
  exportType: "guest_list_alpha",
  format: "csv",
  fileSizeBytes: 512,
  sha256: "a".repeat(64),
};

test("export source loads a consistent published revision with only export fields", async () => {
  const { app } = setup();
  const result = await requestJson(app, "/events/" + EVENT_ID + "/exports/source" + sourceQuery, "GET");
  assert.equal(result.response.status, 200);
  assert.equal(result.body.sourceStamp, "Published plan · revision 1");
  assert.equal(result.body.event.name, "Aarav & Ananya");
  assert.equal(result.body.guests.length, 2);
  assert.equal(result.body.assignments.length, 2);
  assert.equal("dietaryPreference" in result.body.guests[0], false);
  assert.equal("notes" in result.body.guests[0], false);
  assert.equal(result.body.venue.tables[0].label, "Table 1");
});

test("draft export source is explicitly stamped and tied to the active revision", async () => {
  const { app } = setup();
  const result = await requestJson(app, "/events/" + EVENT_ID + "/exports/source?source=draft", "GET");
  assert.equal(result.response.status, 200);
  assert.equal(result.body.sourceStamp, "DRAFT · revision 2, not published");
  assert.equal(result.body.revision.version, 4);
  assert.equal(result.body.assignments.length, 1);
  const review = await requestJson(app, "/events/" + EVENT_ID + "/exports/source?source=review", "GET");
  assert.equal(review.response.status, 409);
});

test("export upload is verified in S3 before the manifest becomes downloadable", async () => {
  const { app, uploaded, getLastDownloadVersionId } = setup();
  const created = await requestJson(app, "/events/" + EVENT_ID + "/exports", "POST", createBody);
  assert.equal(created.response.status, 201);
  const exportId = created.body.export.id as string;
  assert.equal(created.body.export.status, "pending_upload");
  assert.equal(created.body.upload.method, "PUT");
  assert.equal(created.body.upload.headers["x-amz-checksum-sha256"], Buffer.from("a".repeat(64), "hex").toString("base64"));
  assert.equal(created.body.export.fileName, "shaadise-guest-list-a-z-published-r1.csv");

  const before = await requestJson(app, "/events/" + EVENT_ID + "/exports/" + exportId, "GET");
  assert.equal(before.response.status, 409);

  const objectKey = "events/" + EVENT_ID + "/exports/" + exportId + "/" + created.body.export.fileName;
  uploaded.set(objectKey, {
    contentLength: 512,
    contentType: "text/csv",
    metadata: { sha256: "a".repeat(64), "export-id": exportId, "event-id": EVENT_ID },
    checksumSha256: Buffer.from("a".repeat(64), "hex").toString("base64"),
    versionId: "s3-version-001",
  });
  const completed = await requestJson(app, "/events/" + EVENT_ID + "/exports/" + exportId, "POST", { action: "complete" });
  assert.equal(completed.response.status, 200);
  assert.equal(completed.body.export.status, "ready");

  const listed = await requestJson(app, "/events/" + EVENT_ID + "/exports", "GET");
  assert.equal(listed.response.status, 200);
  assert.equal(listed.body.count, 1);
  assert.equal(listed.body.exports[0].id, exportId);
  assert.equal(listed.body.exports[0].status, "ready");

  const download = await requestJson(app, "/events/" + EVENT_ID + "/exports/" + exportId, "GET");
  assert.equal(download.response.status, 200);
  assert.match(download.body.download.url, /^https:\/\/downloads\.example\//);
  assert.equal(download.body.download.expiresInSeconds, 300);
  assert.equal(getLastDownloadVersionId(), "s3-version-001");

  const repeatedComplete = await requestJson(app, "/events/" + EVENT_ID + "/exports/" + exportId, "POST", { action: "complete" });
  assert.equal(repeatedComplete.response.status, 200);
  assert.equal(repeatedComplete.body.idempotent, true);
});

test("export completion rejects absent or mismatched S3 objects", async () => {
  const first = setup();
  const created = await requestJson(first.app, "/events/" + EVENT_ID + "/exports", "POST", createBody);
  const exportId = created.body.export.id as string;
  const missing = await requestJson(first.app, "/events/" + EVENT_ID + "/exports/" + exportId, "POST", { action: "complete" });
  assert.equal(missing.response.status, 409);
  assert.equal(missing.body.error.code, "EXPORT_UPLOAD_MISSING");

  const second = setup();
  const created2 = await requestJson(second.app, "/events/" + EVENT_ID + "/exports", "POST", createBody);
  const id2 = created2.body.export.id as string;
  const objectKey = "events/" + EVENT_ID + "/exports/" + id2 + "/" + created2.body.export.fileName;
  second.uploaded.set(objectKey, {
    contentLength: 513, contentType: "text/csv",
    metadata: { sha256: "a".repeat(64), "export-id": id2, "event-id": EVENT_ID },
    checksumSha256: Buffer.from("a".repeat(64), "hex").toString("base64"),
    versionId: "s3-version-002",
  });
  const mismatch = await requestJson(second.app, "/events/" + EVENT_ID + "/exports/" + id2, "POST", { action: "complete" });
  assert.equal(mismatch.response.status, 422);
  assert.equal(mismatch.body.error.code, "EXPORT_UPLOAD_MISMATCH");
});


test("export completion rejects a native S3 checksum mismatch even when custom metadata matches", async () => {
  const { app, uploaded } = setup();
  const created = await requestJson(app, "/events/" + EVENT_ID + "/exports", "POST", createBody);
  const exportId = created.body.export.id as string;
  const objectKey = "events/" + EVENT_ID + "/exports/" + exportId + "/" + created.body.export.fileName;
  uploaded.set(objectKey, {
    contentLength: 512,
    contentType: "text/csv",
    metadata: { sha256: "a".repeat(64), "export-id": exportId, "event-id": EVENT_ID },
    checksumSha256: Buffer.from("b".repeat(64), "hex").toString("base64"),
    versionId: "s3-version-bad",
  });
  const mismatch = await requestJson(app, "/events/" + EVENT_ID + "/exports/" + exportId, "POST", { action: "complete" });
  assert.equal(mismatch.response.status, 422);
  assert.equal(mismatch.body.error.code, "EXPORT_UPLOAD_MISMATCH");
});

test("export completion refuses an S3 object without an immutable version ID", async () => {
  const { app, uploaded } = setup();
  const created = await requestJson(app, "/events/" + EVENT_ID + "/exports", "POST", createBody);
  const exportId = created.body.export.id as string;
  const objectKey = "events/" + EVENT_ID + "/exports/" + exportId + "/" + created.body.export.fileName;
  uploaded.set(objectKey, {
    contentLength: 512,
    contentType: "text/csv",
    metadata: { sha256: "a".repeat(64), "export-id": exportId, "event-id": EVENT_ID },
    checksumSha256: Buffer.from("a".repeat(64), "hex").toString("base64"),
  });
  const missingVersion = await requestJson(app, "/events/" + EVENT_ID + "/exports/" + exportId, "POST", { action: "complete" });
  assert.equal(missingVersion.response.status, 422);
});

test("coordinators can create/download exports but unrelated users cannot access event exports", async () => {
  const { app } = setup();
  const deniedSource = await requestJson(app, "/events/" + EVENT_ID + "/exports/source" + sourceQuery, "GET", undefined, otherEnv);
  assert.equal(deniedSource.response.status, 403);
  const deniedCreate = await requestJson(app, "/events/" + EVENT_ID + "/exports", "POST", createBody, otherEnv);
  assert.equal(deniedCreate.response.status, 403);
  const allowedSource = await requestJson(app, "/events/" + EVENT_ID + "/exports/source" + sourceQuery, "GET", undefined, coordinatorEnv);
  assert.equal(allowedSource.response.status, 200);
  const allowedCreate = await requestJson(app, "/events/" + EVENT_ID + "/exports", "POST", createBody, coordinatorEnv);
  assert.equal(allowedCreate.response.status, 201);
});

test("invalid formats, oversized files, and archived-event export creation are rejected", async () => {
  const { app, records } = setup();
  const badFormat = await requestJson(app, "/events/" + EVENT_ID + "/exports", "POST", { ...createBody, exportType: "venue_chart", format: "csv" });
  assert.equal(badFormat.response.status, 400);
  const tooLarge = await requestJson(app, "/events/" + EVENT_ID + "/exports", "POST", { ...createBody, fileSizeBytes: 21 * 1024 * 1024 });
  assert.equal(tooLarge.response.status, 400);
  const smallCsv = await requestJson(app, "/events/" + EVENT_ID + "/exports", "POST", { ...createBody, fileSizeBytes: 1 });
  assert.equal(smallCsv.response.status, 201);
  records.get(key("EVENT#" + EVENT_ID, "META"))!.status = "archived";
  const archived = await requestJson(app, "/events/" + EVENT_ID + "/exports", "POST", createBody);
  assert.equal(archived.response.status, 409);
});

test("draft source refuses a changed active revision pointer and venue geometry mismatch", async () => {
  const first = setup();
  const stateKey = key("EVENT#" + EVENT_ID, "SEATING#STATE");
  first.records.get(stateKey)!.data!.activeDraftRevisionId = REVISION_ID;
  const staleDraft = await requestJson(first.app, "/events/" + EVENT_ID + "/exports/source?source=draft", "GET");
  assert.equal(staleDraft.response.status, 409);

  const second = setup();
  second.records.get(key("EVENT#" + EVENT_ID, "VENUE#" + VENUE_ID))!.data!.geometryVersion = 2;
  const staleVenue = await requestJson(second.app, "/events/" + EVENT_ID + "/exports/source" + sourceQuery, "GET");
  assert.equal(staleVenue.response.status, 409);
});
