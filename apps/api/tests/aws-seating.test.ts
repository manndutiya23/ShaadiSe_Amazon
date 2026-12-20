import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import {
  registerAwsSeatingRoutes,
} from "../src/routes/aws-seating.js";
import type {
  AwsSeatingDependencies,
  AwsSeatingWrite,
} from "../src/aws/aws-seating-adapters.js";

const EVENT_ID = "20000000-0000-4000-8000-000000000201";
const VENUE_ID = "30000000-0000-4000-8000-000000000201";
const RUN_ID = "80000000-0000-4000-8000-000000000201";
const REVISION_ID = "90000000-0000-4000-8000-000000000201";
const GUEST_A = "10000000-0000-4000-8000-000000000201";
const GUEST_B = "10000000-0000-4000-8000-000000000202";
const TABLE_A = "50000000-0000-4000-8000-000000000201";
const TABLE_B = "50000000-0000-4000-8000-000000000202";
const CHAIR_A1 = "60000000-0000-4000-8000-000000000201";
const CHAIR_A2 = "60000000-0000-4000-8000-000000000202";
const CHAIR_B1 = "60000000-0000-4000-8000-000000000203";
const OWNER_SUB = "seating-owner-sub";
const COORDINATOR_SUB = "seating-coordinator-sub";

const ownerEnv = { event: { requestContext: { authorizer: { jwt: { claims: { sub: OWNER_SUB } } } } } };
const coordinatorEnv = { event: { requestContext: { authorizer: { jwt: { claims: { sub: COORDINATOR_SUB } } } } } };
const otherEnv = { event: { requestContext: { authorizer: { jwt: { claims: { sub: "other-sub" } } } } } };
const key = (PK: string, SK: string) => `${PK}|${SK}`;

function setup() {
  const records = new Map<string, Record<string, unknown>>();
  const PK = `EVENT#${EVENT_ID}`;
  records.set(key(PK, "META"), {
    PK, SK: "META", id: EVENT_ID, ownerCognitoSub: OWNER_SUB, status: "active", venueId: VENUE_ID,
  });
  records.set(key(PK, `MEMBER#${COORDINATOR_SUB}`), { PK, SK: `MEMBER#${COORDINATOR_SUB}`, role: "coordinator" });
  records.set(key(PK, `VENUE#${VENUE_ID}`), {
    PK, SK: `VENUE#${VENUE_ID}`, entityType: "VENUE",
    data: {
      id: VENUE_ID, eventId: EVENT_ID, geometryVersion: 1,
      tables: [
        { id: TABLE_A, label: "Table A", capacity: 2, locked: false, chairs: [
          { id: CHAIR_A1, locked: false }, { id: CHAIR_A2, locked: false },
        ] },
        { id: TABLE_B, label: "Table B", capacity: 2, locked: false, chairs: [{ id: CHAIR_B1, locked: false }] },
      ],
    },
  });
  const guest = (id: string, fullName: string, familyGroupId: string) => ({
    id, eventId: EVENT_ID, fullName, familyGroupId, status: "active",
  });
  for (const person of [guest(GUEST_A, "Aarav Sharma", "family-a"), guest(GUEST_B, "Meera Sharma", "family-b")]) {
    records.set(key(PK, `GUEST#${person.id}`), { PK, SK: `GUEST#${person.id}`, entityType: "GUEST", data: person });
  }
  records.set(key(PK, `PROPOSAL#${RUN_ID}`), {
    PK, SK: `PROPOSAL#${RUN_ID}`, eventId: EVENT_ID,
    result: {
      status: "completed",
      assignments: [
        { guestId: GUEST_A, tableId: TABLE_A, chairId: CHAIR_A1, locked: false, source: "optimizer" },
        { guestId: GUEST_B, tableId: TABLE_A, chairId: CHAIR_A2, locked: false, source: "optimizer" },
      ],
    },
  });

  const deps: AwsSeatingDependencies = {
    tableName: "shaadise-test-table",
    getItem: async <T extends Record<string, unknown>>(partition: string, sort: string): Promise<T | null> =>
      (records.get(key(partition, sort)) as T | undefined) ?? null,
    queryItems: async <T extends Record<string, unknown>>(partition: string, prefix: string, limit: number, cursor?: { PK: string; SK: string }) => {
      const matching = [...records.values()]
        .filter((item) => item.PK === partition && typeof item.SK === "string" && item.SK.startsWith(prefix))
        .sort((a, b) => String(a.SK).localeCompare(String(b.SK)));
      const start = cursor ? matching.findIndex((item) => item.SK === cursor.SK) + 1 : 0;
      const items = matching.slice(Math.max(start, 0), Math.max(start, 0) + limit) as T[];
      return {
        items,
        ...(start + limit < matching.length ? { lastEvaluatedKey: { PK: partition, SK: String(items[items.length - 1].SK) } } : {}),
      };
    },
    transactWrite: async (actions: AwsSeatingWrite[]) => {
      for (const action of actions) {
        if (action.kind === "put" && action.condition?.kind === "absent") {
          if (records.has(key(String(action.item.PK), String(action.item.SK)))) return false;
        }
        if (action.kind === "put" && action.condition?.kind === "version") {
          const existing = records.get(key(String(action.item.PK), String(action.item.SK)));
          const data = existing?.data;
          if (!data || typeof data !== "object" || (data as Record<string, unknown>).version !== action.condition.expected) return false;
        }
      }
      for (const action of actions) {
        if (action.kind === "put") records.set(key(String(action.item.PK), String(action.item.SK)), structuredClone(action.item));
        else records.delete(key(action.key.PK, action.key.SK));
      }
      return true;
    },
    newId: () => REVISION_ID,
    now: () => new Date("2026-12-20T08:00:00.000Z"),
  };
  const app = createApp((api) => registerAwsSeatingRoutes(api, deps));
  return { app, records };
}

async function jsonRequest(app: ReturnType<typeof createApp>, path: string, method: string, body?: unknown, env = ownerEnv) {
  const response = await app.request(`http://localhost${path}`, {
    method,
    ...(body === undefined ? {} : {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  }, env);
  return { response, body: await response.json() as Record<string, any> };
}

test("seating draft is created from a completed optimizer proposal and can be manually edited", async () => {
  const { app } = setup();
  const created = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "POST", { optimizationRunId: RUN_ID });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.draft.status, "draft");
  assert.equal(created.body.assignments.length, 2);

  const edited = await jsonRequest(app, `/events/${EVENT_ID}/seating/assignments`, "PATCH", {
    revisionId: REVISION_ID,
    expectedVersion: 1,
    operations: [{ type: "move_guest", guestId: GUEST_A, targetTableId: TABLE_B }],
  }, coordinatorEnv);
  assert.equal(edited.response.status, 200);
  const moved = edited.body.assignments.find((item: Record<string, unknown>) => item.guestId === GUEST_A);
  assert.equal(moved.tableId, TABLE_B);
  assert.equal(moved.source, "manual");
  assert.equal(moved.locked, false);
  assert.equal(edited.body.draft.version, 2);
});

test("family locks survive draft reads and prevent an unapproved move", async () => {
  const { app } = setup();
  const created = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "POST", { optimizationRunId: RUN_ID });
  assert.equal(created.response.status, 201);
  const locked = await jsonRequest(app, `/events/${EVENT_ID}/seating/assignments`, "PATCH", {
    revisionId: REVISION_ID,
    expectedVersion: 1,
    operations: [{ type: "set_family_group_lock", familyGroupId: "family-a", locked: true }],
  }, coordinatorEnv);
  assert.equal(locked.response.status, 200);
  const read = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "GET");
  assert.deepEqual(read.body.locks.familyGroupIds, ["family-a"]);
  assert.deepEqual(read.body.lockedGuestIds, [GUEST_A]);

  const denied = await jsonRequest(app, `/events/${EVENT_ID}/seating/assignments`, "PATCH", {
    revisionId: REVISION_ID,
    expectedVersion: 2,
    operations: [{ type: "move_guest", guestId: GUEST_A, targetTableId: TABLE_B }],
  }, coordinatorEnv);
  assert.equal(denied.response.status, 409);
  assert.equal(denied.body.error.code, "ASSIGNMENT_LOCKED");
});

test("draft writes enforce optimistic version checks and event membership", async () => {
  const { app } = setup();
  const created = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "POST", { optimizationRunId: RUN_ID });
  assert.equal(created.response.status, 201);
  const stale = await jsonRequest(app, `/events/${EVENT_ID}/seating/assignments`, "PATCH", {
    revisionId: REVISION_ID,
    expectedVersion: 9,
    operations: [{ type: "move_guest", guestId: GUEST_A, targetTableId: TABLE_B }],
  });
  assert.equal(stale.response.status, 409);
  assert.equal(stale.body.error.code, "DRAFT_VERSION_CONFLICT");
  const outsider = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "GET", undefined, otherEnv);
  assert.equal(outsider.response.status, 403);
});
