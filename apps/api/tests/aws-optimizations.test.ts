import assert from "node:assert/strict";
import { test } from "node:test";

import { createApp } from "../src/app.js";
import {
  registerAwsOptimizationRoutes,
  type AwsOptimizationDependencies,
  type EventRecord,
  type OptimizationProposalRecord,
  type OptimizationRunRecord,
  type PersistedSeatingContext,
  type WorkflowExecution,
} from "../src/routes/aws-optimizations.js";

const EVENT_ID = "20000000-0000-4000-8000-000000000201";
const RUN_ID = "80000000-0000-4000-8000-000000000201";
const VENUE_ID = "30000000-0000-4000-8000-000000000201";
const GUEST_ID = "10000000-0000-4000-8000-000000000201";
const TABLE_ID = "50000000-0000-4000-8000-000000000201";
const CHAIR_ID = "60000000-0000-4000-8000-000000000201";
const OWNER_SUB = "cognito-owner-sub-201";
const OTHER_SUB = "another-cognito-sub";

const ownerEnv = {
  event: {
    requestContext: {
      authorizer: {
        jwt: {
          claims: { sub: OWNER_SUB },
        },
      },
    },
  },
};

const otherEnv = {
  event: {
    requestContext: {
      authorizer: {
        jwt: {
          claims: { sub: OTHER_SUB },
        },
      },
    },
  },
};

function optimizationRequest() {
  return {
    schemaVersion: "1.0",
    optimizationRunId: RUN_ID,
    eventId: EVENT_ID,
    venueId: VENUE_ID,
    venueGeometryVersion: 1,
    guestSnapshotVersion: "guests-v1",
    constraintSnapshotVersion: "constraints-v1",
    guests: [{ id: GUEST_ID, status: "active", familyGroupId: "family-a" }],
    venue: {
      id: VENUE_ID,
      eventId: EVENT_ID,
      tables: [{ id: TABLE_ID, capacity: 1, chairs: [{ id: CHAIR_ID }] }],
    },
    constraints: [],
    existingAssignments: [],
    mode: "mixed",
  };
}

function optimizationResult() {
  return {
    schemaVersion: "1.0",
    optimizationRunId: RUN_ID,
    eventId: EVENT_ID,
    status: "completed",
    assignments: [{
      guestId: GUEST_ID,
      tableId: TABLE_ID,
      chairId: CHAIR_ID,
      locked: false,
      source: "optimizer",
    }],
    violations: [],
    explanations: ["Synthetic AWS integration test"],
    changedGuestIds: [GUEST_ID],
    metrics: { assignedCount: 1, unassignedCount: 0, tablesUsed: 1 },
    generatedAt: "2026-12-19T12:00:00.000Z",
  };
}

function setup() {
  const events = new Map<string, EventRecord>();
  const runs = new Map<string, OptimizationRunRecord>();
  const proposals = new Map<string, OptimizationProposalRecord>();
  const snapshots = new Map<string, string>();
  let execution: WorkflowExecution = { status: "RUNNING" };
  let startCalls = 0;
  let describeCalls = 0;
  let lastExecutionInput: Record<string, unknown> | undefined;
  let seatingContext: PersistedSeatingContext | null = null;

  const dependencies: AwsOptimizationDependencies = {
    tableName: "shaadise-test-table",
    bucketName: "shaadise-test-bucket",
    stateMachineArn: "arn:aws:states:ap-south-1:123456789012:stateMachine:test",
    store: {
      getEvent: async (eventId) => events.get(eventId) ?? null,
      putEvent: async (event) => {
        if (events.has(event.id)) return false;
        events.set(event.id, event);
        return true;
      },
      getMembership: async () => null,
      getRun: async (eventId, runId) => runs.get(`${eventId}:${runId}`) ?? null,
      putRun: async (run) => {
        const key = `${run.eventId}:${run.optimizationRunId}`;
        if (runs.has(key)) return false;
        runs.set(key, run);
        return true;
      },
      saveRun: async (run) => {
        runs.set(`${run.eventId}:${run.optimizationRunId}`, run);
      },
      getProposal: async (eventId, runId) => proposals.get(`${eventId}:${runId}`) ?? null,
      getSeatingContext: async () => seatingContext,
      saveProposal: async (proposal) => {
        proposals.set(`${proposal.eventId}:${proposal.optimizationRunId}`, proposal);
      },
    },
    snapshots: {
      putSnapshot: async (key, body) => {
        snapshots.set(key, body);
        return { versionId: "snapshot-version-1" };
      },
      getSnapshot: async (key) => {
        const value = snapshots.get(key);
        if (value === undefined) throw new Error("Snapshot not found");
        return value;
      },
    },
    workflow: {
      start: async (input) => {
        startCalls += 1;
        lastExecutionInput = input;
        return { executionArn: "arn:aws:states:ap-south-1:123456789012:execution:test:run-201" };
      },
      describe: async () => {
        describeCalls += 1;
        return execution;
      },
    },
    now: () => new Date("2026-12-19T12:00:00.000Z"),
  };

  const app = createApp((api) => registerAwsOptimizationRoutes(api, dependencies));
  return {
    app,
    dependencies,
    events,
    runs,
    proposals,
    snapshots,
    setExecution: (value: WorkflowExecution) => { execution = value; },
    getStartCalls: () => startCalls,
    getDescribeCalls: () => describeCalls,
    getLastExecutionInput: () => lastExecutionInput,
    setSeatingContext: (value: PersistedSeatingContext | null) => { seatingContext = value; },
  };
}

async function createOwnerEvent(app: ReturnType<typeof createApp>, env: { event?: unknown } = ownerEnv) {
  return app.request(`http://localhost/events/${EVENT_ID}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Synthetic wedding", venueId: VENUE_ID }),
  }, env);
}

test("protected event creation requires a Cognito JWT principal", async () => {
  const { app } = setup();
  const response = await createOwnerEvent(app, {});
  const body = await response.json();

  assert.equal(response.status, 401);
  assert.equal(body.error.code, "UNAUTHENTICATED");
});

test("event owner is taken from verified Cognito claims, not request JSON", async () => {
  const { app, events } = setup();
  const response = await app.request(`http://localhost/events/${EVENT_ID}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Synthetic wedding",
      venueId: VENUE_ID,
      ownerCognitoSub: OTHER_SUB,
    }),
  }, ownerEnv);

  assert.equal(response.status, 201);
  assert.equal(events.get(EVENT_ID)?.ownerCognitoSub, OWNER_SUB);
});

test("optimization persists an S3 snapshot, starts Step Functions and is idempotent", async () => {
  const setupResult = setup();
  const { app, snapshots, runs, getStartCalls, getLastExecutionInput } = setupResult;
  const eventResponse = await createOwnerEvent(app);
  assert.equal(eventResponse.status, 201);

  const request = optimizationRequest();
  const url = `http://localhost/events/${EVENT_ID}/optimizations`;
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  } as const;

  const first = await app.request(url, init, ownerEnv);
  const firstBody = await first.json();
  assert.equal(first.status, 202);
  assert.equal(firstBody.status, "accepted");
  assert.equal(firstBody.optimizationRunId, RUN_ID);
  assert.equal(first.headers.get("Location"), firstBody.statusUrl);

  const key = `events/${EVENT_ID}/snapshots/${RUN_ID}.json`;
  assert.equal(snapshots.has(key), true);
  assert.match(String(runs.get(`${EVENT_ID}:${RUN_ID}`)?.snapshotSha256), /^[a-f0-9]{64}$/);
  assert.deepEqual(getLastExecutionInput(), {
    schemaVersion: "1.0",
    optimizationRunId: RUN_ID,
    eventId: EVENT_ID,
    snapshot: {
      bucket: "shaadise-test-bucket",
      key,
      sha256: runs.get(`${EVENT_ID}:${RUN_ID}`)?.snapshotSha256,
      versionId: "snapshot-version-1",
    },
  });

  const second = await app.request(url, init, ownerEnv);
  assert.equal(second.status, 202);
  assert.equal(getStartCalls(), 1);
});


test("optimizer rebuilds family and table locks from persisted seating instead of browser state", async () => {
  const state = setup();
  const { app, snapshots, runs, setSeatingContext } = state;
  await createOwnerEvent(app);
  setSeatingContext({
    status: "draft",
    revisionId: "90000000-0000-4000-8000-000000000209",
    revisionVersion: 4,
    venueGeometryVersion: 1,
    assignments: [{
      guestId: GUEST_ID, tableId: TABLE_ID, chairId: CHAIR_ID, locked: false, source: "manual",
    }],
    locks: { familyGroupIds: ["family-a"], tableIds: [TABLE_ID] },
    lockedGuestIds: [GUEST_ID],
  });
  const request = optimizationRequest();
  request.existingAssignments = [];
  const response = await app.request(`http://localhost/events/${EVENT_ID}/optimizations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  }, ownerEnv);
  assert.equal(response.status, 202);
  const snapshot = JSON.parse(snapshots.get(`events/${EVENT_ID}/snapshots/${RUN_ID}.json`) ?? "{}");
  assert.deepEqual(snapshot.existingAssignments, [{
    guestId: GUEST_ID, tableId: TABLE_ID, chairId: CHAIR_ID, locked: true, source: "manual",
  }]);
  assert.equal(snapshot.venue.tables[0].locked, true);
  assert.equal(runs.get(`${EVENT_ID}:${RUN_ID}`)?.baseSeatingStatus, "draft");
  assert.equal(runs.get(`${EVENT_ID}:${RUN_ID}`)?.baseSeatingRevisionId, "90000000-0000-4000-8000-000000000209");
  assert.equal(runs.get(`${EVENT_ID}:${RUN_ID}`)?.baseSeatingRevisionVersion, 4);
});

test("optimizer refuses to start while an immutable seating snapshot is being published", async () => {
  const state = setup();
  const { app, setSeatingContext, getStartCalls } = state;
  await createOwnerEvent(app);
  setSeatingContext({
    status: "publishing",
    venueGeometryVersion: 1,
    assignments: [],
    locks: { familyGroupIds: [], tableIds: [] },
    lockedGuestIds: [],
  });
  const response = await app.request(`http://localhost/events/${EVENT_ID}/optimizations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(optimizationRequest()),
  }, ownerEnv);
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.equal(body.error.code, "PUBLICATION_IN_PROGRESS");
  assert.equal(getStartCalls(), 0);
});

test("a different authenticated user cannot start an event optimization", async () => {
  const { app, getStartCalls } = setup();
  await createOwnerEvent(app);

  const response = await app.request(`http://localhost/events/${EVENT_ID}/optimizations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(optimizationRequest()),
  }, otherEnv);
  const body = await response.json();

  assert.equal(response.status, 403);
  assert.equal(body.error.code, "FORBIDDEN");
  assert.equal(getStartCalls(), 0);
});

test("successful Step Functions output is validated and persisted as an event proposal", async () => {
  const state = setup();
  const { app, proposals, runs, setExecution, getDescribeCalls } = state;
  await createOwnerEvent(app);

  await app.request(`http://localhost/events/${EVENT_ID}/optimizations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(optimizationRequest()),
  }, ownerEnv);

  setExecution({
    status: "SUCCEEDED",
    output: JSON.stringify(optimizationResult()),
  });

  const status = await app.request(
    `http://localhost/events/${EVENT_ID}/optimizations/${RUN_ID}`,
    {},
    ownerEnv,
  );
  const body = await status.json();

  assert.equal(status.status, 200);
  assert.equal(body.status, "completed");
  assert.equal(body.result.assignments.length, 1);
  assert.equal(proposals.has(`${EVENT_ID}:${RUN_ID}`), true);
  assert.equal(proposals.get(`${EVENT_ID}:${RUN_ID}`)?.basedOnSeatingStatus, "empty");
  assert.equal(runs.get(`${EVENT_ID}:${RUN_ID}`)?.status, "completed");
  assert.equal(getDescribeCalls(), 1);

  const second = await app.request(
    `http://localhost/events/${EVENT_ID}/optimizations/${RUN_ID}`,
    {},
    ownerEnv,
  );
  assert.equal((await second.json()).status, "completed");
  assert.equal(getDescribeCalls(), 1);
});
