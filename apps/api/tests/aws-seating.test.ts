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
const RUN_ID_2 = "80000000-0000-4000-8000-000000000202";
const REVISION_ID = "90000000-0000-4000-8000-000000000201";
const ROLLBACK_REVISION_ID = "90000000-0000-4000-8000-000000000202";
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
  let idCalls = 0;
  const PK = `EVENT#${EVENT_ID}`;
  records.set(key(PK, "META"), {
    PK, SK: "META", id: EVENT_ID, ownerCognitoSub: OWNER_SUB, status: "active", venueId: VENUE_ID,
  });
  records.set(key(PK, `MEMBER#${COORDINATOR_SUB}`), { PK, SK: `MEMBER#${COORDINATOR_SUB}`, role: "coordinator" });
  records.set(key(PK, `VENUE#${VENUE_ID}`), {
    PK, SK: `VENUE#${VENUE_ID}`, entityType: "VENUE",
    data: {
      id: VENUE_ID, eventId: EVENT_ID, geometryVersion: 1,
      objects: [],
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
    ...(id === GUEST_A ? { accessibility: { wheelchairAccess: true } } : {}),
  });
  for (const person of [guest(GUEST_A, "Aarav Sharma", "family-a"), guest(GUEST_B, "Meera Sharma", "family-b")]) {
    records.set(key(PK, `GUEST#${person.id}`), { PK, SK: `GUEST#${person.id}`, entityType: "GUEST", data: person });
  }
  records.set(key(PK, `PROPOSAL#${RUN_ID}`), {
    PK, SK: `PROPOSAL#${RUN_ID}`, eventId: EVENT_ID,
    basedOnSeatingStatus: "empty",
    result: {
      status: "completed",
      assignments: [
        { guestId: GUEST_A, tableId: TABLE_A, chairId: CHAIR_A1, locked: false, source: "optimizer" },
        { guestId: GUEST_B, tableId: TABLE_A, chairId: CHAIR_A2, locked: false, source: "optimizer" },
      ],
    },
  });
  records.set(key(PK, `PROPOSAL#${RUN_ID_2}`), {
    PK, SK: `PROPOSAL#${RUN_ID_2}`, eventId: EVENT_ID,
    basedOnSeatingStatus: "draft",
    basedOnSeatingRevisionId: REVISION_ID,
    basedOnSeatingRevisionVersion: 2,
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
        if (action.kind === "check") {
          const existing = records.get(key(action.key.PK, action.key.SK));
          const data = existing?.data;
          if (!data || typeof data !== "object" || (data as Record<string, unknown>).geometryVersion !== action.condition.expected) return false;
        }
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
        else if (action.kind === "delete") records.delete(key(action.key.PK, action.key.SK));
      }
      return true;
    },
    newId: () => (++idCalls === 1 ? REVISION_ID : ROLLBACK_REVISION_ID),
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


test("review requires full active-guest coverage and publication is owner-only, immutable and idempotent", async () => {
  const { app, records } = setup();
  const created = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "POST", { optimizationRunId: RUN_ID });
  assert.equal(created.response.status, 201);

  const reviewed = await jsonRequest(app, `/events/${EVENT_ID}/seating/validate`, "POST", { expectedVersion: 1 }, coordinatorEnv);
  assert.equal(reviewed.response.status, 200);
  assert.equal(reviewed.body.report.valid, true);
  assert.equal(reviewed.body.report.warnings, 1);
  assert.equal(reviewed.body.revision.status, "review");
  assert.equal(reviewed.body.revision.version, 2);

  const denied = await jsonRequest(app, `/events/${EVENT_ID}/seating/publish`, "POST", {
    revisionId: REVISION_ID, expectedVersion: 2, acknowledgeWarnings: true,
  }, coordinatorEnv);
  assert.equal(denied.response.status, 403);

  const unacknowledged = await jsonRequest(app, `/events/${EVENT_ID}/seating/publish`, "POST", {
    revisionId: REVISION_ID, expectedVersion: 2,
  });
  assert.equal(unacknowledged.response.status, 409);
  assert.equal(unacknowledged.body.error.code, "REVIEW_WARNINGS_UNACKNOWLEDGED");

  const published = await jsonRequest(app, `/events/${EVENT_ID}/seating/publish`, "POST", {
    revisionId: REVISION_ID, expectedVersion: 2, acknowledgeWarnings: true,
  });
  assert.equal(published.response.status, 200);
  assert.equal(published.body.revision.status, "published");
  assert.equal(published.body.revision.warningsAcknowledgedByCognitoSub, OWNER_SUB);
  assert.equal(published.body.assignmentCount, 2);

  const snapshotA = records.get(key(`EVENT#${EVENT_ID}`, `ASSIGNMENT#${REVISION_ID}#${GUEST_A}`));
  assert.equal((snapshotA?.data as Record<string, unknown>).guestId, GUEST_A);

  const history = await jsonRequest(app, `/events/${EVENT_ID}/revisions`, "GET");
  assert.equal(history.response.status, 200);
  assert.equal(history.body.revisions.length, 1);
  const detail = await jsonRequest(app, `/events/${EVENT_ID}/revisions/${REVISION_ID}`, "GET");
  assert.equal(detail.response.status, 200);
  assert.equal(detail.body.assignments.length, 2);

  const repeated = await jsonRequest(app, `/events/${EVENT_ID}/seating/publish`, "POST", {
    revisionId: REVISION_ID, expectedVersion: 2,
  });
  assert.equal(repeated.response.status, 200);
  assert.equal(repeated.body.idempotent, true);

  const rollback = await jsonRequest(app, `/events/${EVENT_ID}/revisions/${REVISION_ID}/rollback`, "POST", {});
  assert.equal(rollback.response.status, 201);
  assert.notEqual(rollback.body.draft.id, REVISION_ID);
  assert.equal(rollback.body.draft.id, ROLLBACK_REVISION_ID);
  assert.equal(rollback.body.draft.basedOnRevisionId, REVISION_ID);
  assert.equal(rollback.body.assignments.length, 2);
  const sourceAfterRollback = records.get(key(`EVENT#${EVENT_ID}`, `ASSIGNMENT#${REVISION_ID}#${GUEST_A}`));
  assert.equal((sourceAfterRollback?.data as Record<string, unknown>).tableId, TABLE_A);
  const rollbackAssignment = records.get(key(`EVENT#${EVENT_ID}`, `ASSIGNMENT#DRAFT#${ROLLBACK_REVISION_ID}#${GUEST_A}`));
  assert.equal((rollbackAssignment?.data as Record<string, unknown>).tableId, TABLE_A);
});


test("optimizer proposal can explicitly replace a draft while retaining family locks", async () => {
  const { app, records } = setup();
  const created = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "POST", { optimizationRunId: RUN_ID });
  assert.equal(created.response.status, 201);

  const lock = await jsonRequest(app, `/events/${EVENT_ID}/seating/assignments`, "PATCH", {
    revisionId: REVISION_ID,
    expectedVersion: 1,
    operations: [{ type: "set_family_group_lock", familyGroupId: "family-a", locked: true }],
  });
  assert.equal(lock.response.status, 200);
  assert.equal(lock.body.draft.version, 2);

  const replaced = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "POST", {
    optimizationRunId: RUN_ID_2,
    replaceDraftRevisionId: REVISION_ID,
    expectedDraftVersion: 2,
  });
  assert.equal(replaced.response.status, 201);
  assert.equal(replaced.body.draft.id, ROLLBACK_REVISION_ID);
  assert.equal(replaced.body.draft.basedOnRevisionId, REVISION_ID);
  assert.deepEqual(replaced.body.draft.locks.familyGroupIds, ["family-a"]);

  const previous = records.get(key(`EVENT#${EVENT_ID}`, `REVISION#000001#${REVISION_ID}`));
  assert.equal((previous?.data as Record<string, unknown>).status, "abandoned");
  assert.equal(records.has(key(`EVENT#${EVENT_ID}`, `ASSIGNMENT#DRAFT#${REVISION_ID}#${GUEST_A}`)), false);
  assert.equal(records.has(key(`EVENT#${EVENT_ID}`, `ASSIGNMENT#DRAFT#${ROLLBACK_REVISION_ID}#${GUEST_A}`)), true);
});


test("an optimizer proposal based on an old draft version cannot replace newer manual edits", async () => {
  const { app, records } = setup();
  const created = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "POST", { optimizationRunId: RUN_ID });
  assert.equal(created.response.status, 201);
  const lock = await jsonRequest(app, `/events/${EVENT_ID}/seating/assignments`, "PATCH", {
    revisionId: REVISION_ID,
    expectedVersion: 1,
    operations: [{ type: "set_family_group_lock", familyGroupId: "family-a", locked: true }],
  });
  assert.equal(lock.response.status, 200);
  const laterEdit = await jsonRequest(app, `/events/${EVENT_ID}/seating/assignments`, "PATCH", {
    revisionId: REVISION_ID,
    expectedVersion: 2,
    operations: [{ type: "set_table_lock", tableId: TABLE_A, locked: true }],
  });
  assert.equal(laterEdit.response.status, 200);
  assert.equal(laterEdit.body.draft.version, 3);

  const stale = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "POST", {
    optimizationRunId: RUN_ID_2,
    replaceDraftRevisionId: REVISION_ID,
    expectedDraftVersion: 3,
  });
  assert.equal(stale.response.status, 409);
  assert.equal(stale.body.error.code, "OPTIMIZER_PROPOSAL_STALE");
  const oldRevision = records.get(key(`EVENT#${EVENT_ID}`, `REVISION#000001#${REVISION_ID}`));
  assert.equal((oldRevision?.data as Record<string, unknown>).status, "draft");
});

test("review blocks publication when active guests are unassigned", async () => {
  const { app, records } = setup();
  const created = await jsonRequest(app, `/events/${EVENT_ID}/seating/draft`, "POST", { optimizationRunId: RUN_ID });
  assert.equal(created.response.status, 201);
  const PK = `EVENT#${EVENT_ID}`;
  records.delete(key(PK, `ASSIGNMENT#DRAFT#${REVISION_ID}#${GUEST_B}`));
  const reviewed = await jsonRequest(app, `/events/${EVENT_ID}/seating/validate`, "POST", { expectedVersion: 1 });
  assert.equal(reviewed.response.status, 200);
  assert.equal(reviewed.body.report.valid, false);
  assert.ok(reviewed.body.report.issues.some((item: Record<string, unknown>) => item.code === "ACTIVE_GUESTS_UNASSIGNED"));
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
