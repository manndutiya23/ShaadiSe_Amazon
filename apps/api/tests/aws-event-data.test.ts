import assert from "node:assert/strict";
import { test } from "node:test";

import { createApp } from "../src/app.js";
import {
  registerAwsEventDataRoutes,
} from "../src/routes/aws-event-data.js";
import type {
  AwsEventDataDependencies,
  AwsEventDataKey,
  AwsEventDataPutCondition,
} from "../src/aws/aws-event-data-adapters.js";

const EVENT_ID = "20000000-0000-4000-8000-000000000201";
const VENUE_ID = "30000000-0000-4000-8000-000000000201";
const GUEST_ID = "10000000-0000-4000-8000-000000000201";
const OBJECT_ID = "40000000-0000-4000-8000-000000000201";
const TABLE_ID = "50000000-0000-4000-8000-000000000201";
const CHAIR_ID = "60000000-0000-4000-8000-000000000201";
const OWNER_SUB = "cognito-owner-sub-201";
const COORDINATOR_SUB = "cognito-coordinator-sub-201";
const OTHER_SUB = "cognito-other-sub-201";

const ownerEnv = {
  event: {
    requestContext: {
      authorizer: { jwt: { claims: { sub: OWNER_SUB } } },
    },
  },
};
const coordinatorEnv = {
  event: {
    requestContext: {
      authorizer: { jwt: { claims: { sub: COORDINATOR_SUB } } },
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
  data?: Record<string, unknown>;
};

function key(PK: string, SK: string): string {
  return PK + "|" + SK;
}

function createHarness() {
  const records = new Map<string, Stored>();
  let timestamp = 0;
  let idNumber = 1;
  const dependencies: AwsEventDataDependencies = {
    tableName: "test-table",
    getItem: async <T extends Record<string, unknown>>(PK: string, SK: string) =>
      (records.get(key(PK, SK)) as T | undefined) ?? null,
    putItem: async (item: Record<string, unknown>, condition?: AwsEventDataPutCondition) => {
      const PK = String(item.PK);
      const SK = String(item.SK);
      const storageKey = key(PK, SK);
      const existing = records.get(storageKey);
      if (condition?.kind === "absent" && existing) return false;
      if (condition?.kind === "updatedAt" && existing?.data?.updatedAt !== condition.expected) return false;
      if (condition?.kind === "geometryVersion" && existing?.data?.geometryVersion !== condition.expected) return false;
      records.set(storageKey, structuredClone(item) as Stored);
      return true;
    },
    queryItems: async <T extends Record<string, unknown>>(
      PK: string,
      sortKeyPrefix: string,
      limit: number,
      exclusiveStartKey?: AwsEventDataKey,
    ) => {
      const matching = [...records.values()]
        .filter((item) => item.PK === PK && item.SK.startsWith(sortKeyPrefix))
        .sort((left, right) => left.SK.localeCompare(right.SK));
      const startIndex = exclusiveStartKey
        ? matching.findIndex((item) => item.SK === exclusiveStartKey.SK) + 1
        : 0;
      const items = matching.slice(Math.max(0, startIndex), Math.max(0, startIndex) + limit);
      const hasMore = Math.max(0, startIndex) + limit < matching.length;
      const last: AwsEventDataKey | undefined = hasMore && items.length > 0
        ? { PK, SK: items[items.length - 1].SK }
        : undefined;
      return {
        items: items as T[],
        ...(last ? { lastEvaluatedKey: last } : {}),
      };
    },
    deleteItem: async (PK: string, SK: string, expectedUpdatedAt: string) => {
      const storageKey = key(PK, SK);
      const existing = records.get(storageKey);
      if (existing?.data?.updatedAt !== expectedUpdatedAt) return false;
      records.delete(storageKey);
      return true;
    },
    now: () => new Date(Date.UTC(2026, 11, 20, 0, 0, timestamp++)),
    newId: () => "90000000-0000-4000-8000-" + String(idNumber++).padStart(12, "0"),
  };

  const app = createApp((api) => registerAwsEventDataRoutes(api, dependencies));
  records.set(key("EVENT#" + EVENT_ID, "META"), {
    PK: "EVENT#" + EVENT_ID,
    SK: "META",
    entityType: "EVENT",
    id: EVENT_ID,
    ownerCognitoSub: OWNER_SUB,
    status: "draft",
    venueId: VENUE_ID,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
  });
  records.set(key("EVENT#" + EVENT_ID, "MEMBER#" + COORDINATOR_SUB), {
    PK: "EVENT#" + EVENT_ID,
    SK: "MEMBER#" + COORDINATOR_SUB,
    role: "coordinator", status: "active",
  });

  return { app, records };
}

function guestInput() {
  return {
    fullName: "Aarav Sharma",
    ageGroup: "adult",
    familyGroupId: "sharma-family",
    relationshipToCouple: "Friend",
    relationshipToGuests: [],
    dietaryPreference: "vegetarian",
  };
}

function venueInput(geometryVersion = 1) {
  return {
    id: VENUE_ID,
    eventId: EVENT_ID,
    name: "Grand Hall",
    venueType: "indoor",
    dimensions: { width: 30, height: 20, unit: "meters" },
    geometryVersion,
    objects: [{
      id: OBJECT_ID,
      type: "stage",
      position: { x: 10, y: 2 },
      dimensions: { width: 8, height: 3 },
      rotationDegrees: 0,
    }],
    tables: [{
      id: TABLE_ID,
      label: "Table 1",
      shape: "round",
      capacity: 4,
      position: { x: 10, y: 10 },
      dimensions: { width: 2, height: 2 },
      rotationDegrees: 0,
      locked: false,
      chairs: [{
        id: CHAIR_ID,
        position: { x: 11, y: 10 },
        locked: false,
      }],
    }],
  };
}

test("guest routes persist canonical event-scoped records and reject numeric age", async () => {
  const { app, records } = createHarness();
  const created = await app.request(
    "/events/" + EVENT_ID + "/guests",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(guestInput()),
    },
    ownerEnv,
  );
  assert.equal(created.status, 201);
  const payload = await created.json() as { guest: Record<string, unknown> };
  assert.equal(payload.guest.eventId, EVENT_ID);
  assert.equal(payload.guest.ageGroup, "adult");
  assert.equal(typeof payload.guest.id, "string");

  const stored = records.get(key("EVENT#" + EVENT_ID, "GUEST#" + String(payload.guest.id)));
  assert.ok(stored);
  assert.equal(stored.entityType, "GUEST");
  assert.equal(stored.data?.fullName, "Aarav Sharma");
  assert.equal("PK" in (stored.data ?? {}), false);

  const invalid = await app.request(
    "/events/" + EVENT_ID + "/guests",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...guestInput(), age: 22 }),
    },
    ownerEnv,
  );
  assert.equal(invalid.status, 400);
});

test("coordinators can read guests but cannot create, update or cancel them", async () => {
  const { app } = createHarness();
  const created = await app.request(
    "/events/" + EVENT_ID + "/guests",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(guestInput()),
    },
    ownerEnv,
  );
  assert.equal(created.status, 201);
  const guest = (await created.json() as { guest: Record<string, unknown> }).guest;

  const listed = await app.request("/events/" + EVENT_ID + "/guests", {}, coordinatorEnv);
  assert.equal(listed.status, 200);
  assert.equal((await listed.json() as { guests: unknown[] }).guests.length, 1);

  const denied = await app.request(
    "/events/" + EVENT_ID + "/guests",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(guestInput()),
    },
    coordinatorEnv,
  );
  assert.equal(denied.status, 403);

  const deniedDelete = await app.request(
    "/events/" + EVENT_ID + "/guests/" + String(guest.id),
    { method: "DELETE" },
    coordinatorEnv,
  );
  assert.equal(deniedDelete.status, 403);
});

test("revoked coordinators cannot read event data", async () => {
  const { app, records } = createHarness();
  records.set(key("EVENT#" + EVENT_ID, "MEMBER#" + COORDINATOR_SUB), {
    PK: "EVENT#" + EVENT_ID,
    SK: "MEMBER#" + COORDINATOR_SUB,
    role: "coordinator",
    status: "revoked",
  });
  const listed = await app.request("/events/" + EVENT_ID + "/guests", {}, coordinatorEnv);
  assert.equal(listed.status, 403);
});

test("guest deletion soft-cancels the record so references remain resolvable", async () => {
  const { app, records } = createHarness();
  const created = await app.request(
    "/events/" + EVENT_ID + "/guests",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(guestInput()),
    },
    ownerEnv,
  );
  const guest = (await created.json() as { guest: Record<string, unknown> }).guest;
  const guestId = String(guest.id);

  const removed = await app.request(
    "/events/" + EVENT_ID + "/guests/" + guestId,
    { method: "DELETE" },
    ownerEnv,
  );
  assert.equal(removed.status, 200);
  const stored = records.get(key("EVENT#" + EVENT_ID, "GUEST#" + guestId));
  assert.ok(stored);
  assert.equal(stored.data?.status, "cancelled");
});

test("venue writes enforce sequential geometry versions and reject stale updates", async () => {
  const { app } = createHarness();
  const first = await app.request(
    "/events/" + EVENT_ID + "/venue",
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(venueInput(1)),
    },
    ownerEnv,
  );
  assert.equal(first.status, 201);

  const second = await app.request(
    "/events/" + EVENT_ID + "/venue",
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(venueInput(2)),
    },
    coordinatorEnv,
  );
  assert.equal(second.status, 200);

  const stale = await app.request(
    "/events/" + EVENT_ID + "/venue",
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(venueInput(2)),
    },
    ownerEnv,
  );
  assert.equal(stale.status, 409);
});

test("AI constraints require pending approval and can be explicitly approved", async () => {
  const { app } = createHarness();
  const guestResponse = await app.request(
    "/events/" + EVENT_ID + "/guests",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(guestInput()),
    },
    ownerEnv,
  );
  assert.equal(guestResponse.status, 201);
  const guest = (await guestResponse.json() as { guest: Record<string, unknown> }).guest;

  const venueResponse = await app.request(
    "/events/" + EVENT_ID + "/venue",
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(venueInput()),
    },
    ownerEnv,
  );
  assert.equal(venueResponse.status, 201);

  const aiConstraint = {
    type: "near_stage",
    subjectType: "guest",
    subjectIds: [String(guest.id)],
    targetObjectId: OBJECT_ID,
    priority: "prefer",
    source: "ai",
    status: "active",
    description: "Seat this guest near the stage.",
  };
  const rejected = await app.request(
    "/events/" + EVENT_ID + "/constraints",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(aiConstraint),
    },
    ownerEnv,
  );
  assert.equal(rejected.status, 400);

  const pending = await app.request(
    "/events/" + EVENT_ID + "/constraints",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...aiConstraint, status: "pending_approval" }),
    },
    ownerEnv,
  );
  assert.equal(pending.status, 201);
  const constraint = (await pending.json() as { constraint: Record<string, unknown> }).constraint;

  const approved = await app.request(
    "/events/" + EVENT_ID + "/constraints/" + String(constraint.id),
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "active" }),
    },
    ownerEnv,
  );
  assert.equal(approved.status, 200);
  assert.equal((await approved.json() as { constraint: Record<string, unknown> }).constraint.status, "active");
});

test("event access is always derived from verified Cognito claims", async () => {
  const { app } = createHarness();
  const response = await app.request("/events/" + EVENT_ID + "/guests", {}, otherEnv);
  assert.equal(response.status, 403);
  const anonymous = await app.request("/events/" + EVENT_ID + "/guests");
  assert.equal(anonymous.status, 401);
});
