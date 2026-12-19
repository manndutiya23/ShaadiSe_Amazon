import assert from "node:assert/strict";
import { test } from "node:test";

import { createLocalApp } from "../src/local-app.js";

const EVENT_ID = "20000000-0000-4000-8000-000000000101";
const RUN_ID = "80000000-0000-4000-8000-000000000101";
const GUEST_ID = "10000000-0000-4000-8000-000000000101";
const SECOND_GUEST_ID = "10000000-0000-4000-8000-000000000102";
const VENUE_ID = "30000000-0000-4000-8000-000000000101";
const TABLE_ID = "50000000-0000-4000-8000-000000000101";
const SECOND_TABLE_ID = "50000000-0000-4000-8000-000000000102";
const CHAIR_ID = "60000000-0000-4000-8000-000000000101";
const SECOND_CHAIR_ID = "60000000-0000-4000-8000-000000000102";
const ALTERNATE_CHAIR_ID = "60000000-0000-4000-8000-000000000103";

function optimizationRequest() {
  return {
    schemaVersion: "1.0",
    optimizationRunId: RUN_ID,
    eventId: EVENT_ID,
    venueId: VENUE_ID,
    venueGeometryVersion: 1,
    guestSnapshotVersion: "guests-v1",
    constraintSnapshotVersion: "constraints-v1",
    guests: [
      { id: GUEST_ID, status: "active" },
      { id: SECOND_GUEST_ID, status: "active" },
    ],
    venue: {
      id: VENUE_ID,
      eventId: EVENT_ID,
      tables: [
        { id: TABLE_ID, capacity: 1, chairs: [{ id: CHAIR_ID }] },
        { id: SECOND_TABLE_ID, capacity: 1, chairs: [{ id: SECOND_CHAIR_ID }] },
      ],
    },
    constraints: [],
    existingAssignments: [],
    mode: "mixed",
  };
}

function optimizerResult(
  assignments: Array<Record<string, unknown>> = [
    {
      guestId: GUEST_ID,
      tableId: TABLE_ID,
      chairId: CHAIR_ID,
      locked: false,
      source: "optimizer",
    },
  ],
) {
  return {
    schemaVersion: "1.0",
    optimizationRunId: RUN_ID,
    eventId: EVENT_ID,
    status: "completed",
    assignments,
    violations: [],
    explanations: ["Synthetic test result"],
    changedGuestIds: [GUEST_ID],
    metrics: { assignedCount: assignments.length, unassignedCount: 0, tablesUsed: 1 },
    generatedAt: "2026-12-19T09:00:00Z",
  };
}

async function waitForTerminalStatus(api: ReturnType<typeof createLocalApp>) {
  const url = `http://localhost/events/${EVENT_ID}/optimizations/${RUN_ID}`;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await api.request(url);
    const body = await response.json();
    if (body.status === "completed" || body.status === "failed") return body;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Optimization run did not reach a terminal status.");
}

async function startRun(api: ReturnType<typeof createLocalApp>, request = optimizationRequest()) {
  return api.request(`http://localhost/events/${EVENT_ID}/optimizations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

test("POST starts a local optimization run and GET returns the Python proposal", async () => {
  let calls = 0;
  const api = createLocalApp({
    optimizerBaseUrl: "http://optimizer.test",
    fetcher: async (input, init) => {
      calls += 1;
      assert.equal(String(input), "http://optimizer.test/v1/optimize");
      assert.equal(init?.method, "POST");
      assert.equal(JSON.parse(String(init?.body)).optimizationRunId, RUN_ID);
      return new Response(JSON.stringify(optimizerResult()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  const start = await startRun(api);
  const startBody = await start.json();

  assert.equal(start.status, 202);
  assert.equal(startBody.optimizationRunId, RUN_ID);
  assert.equal(startBody.eventId, EVENT_ID);
  assert.equal(startBody.status, "accepted");
  assert.equal(startBody.statusUrl, `/events/${EVENT_ID}/optimizations/${RUN_ID}`);
  assert.equal(start.headers.get("Location"), startBody.statusUrl);

  const completed = await waitForTerminalStatus(api);
  assert.equal(completed.status, "completed");
  assert.equal(completed.result.optimizationRunId, RUN_ID);
  assert.equal(completed.result.eventId, EVENT_ID);
  assert.equal(completed.result.assignments.length, 1);
  assert.equal(completed.result.assignments[0].tableId, TABLE_ID);
  assert.equal(calls, 1);
});

test("POST rejects a request whose eventId does not match the route", async () => {
  const api = createLocalApp({
    fetcher: async () => {
      throw new Error("The optimizer must not be called.");
    },
  });
  const body = { ...optimizationRequest(), eventId: "different-event" };

  const response = await startRun(api, body);
  const payload = await response.json();

  assert.equal(response.status, 400);
  assert.equal(payload.error.code, "VALIDATION_ERROR");
  assert.equal(payload.requestId, response.headers.get("X-Request-Id"));
});

test("GET returns a sanitized failure when the optimizer rejects invalid input", async () => {
  const api = createLocalApp({
    fetcher: async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "VALIDATION_ERROR",
            message: "Internal optimizer detail must not leak.",
            details: [{ pointer: "/guests/0", rule: "required" }],
          },
          requestId: "optimizer-request-id",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
  });

  const start = await startRun(api);
  assert.equal(start.status, 202);

  const failed = await waitForTerminalStatus(api);
  assert.equal(failed.status, "failed");
  assert.equal(failed.error.code, "OPTIMIZER_VALIDATION_ERROR");
  assert.equal(failed.error.message.includes("Internal optimizer detail"), false);
});

test("POST rejects malformed JSON and GET hides unknown run identifiers", async () => {
  const api = createLocalApp();
  const malformed = await api.request(
    `http://localhost/events/${EVENT_ID}/optimizations`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" },
  );
  assert.equal(malformed.status, 400);

  const missing = await api.request(
    `http://localhost/events/${EVENT_ID}/optimizations/${RUN_ID}`,
  );
  assert.equal(missing.status, 404);
});

test("repeating the same run ID does not invoke the optimizer twice", async () => {
  let calls = 0;
  const api = createLocalApp({
    optimizerBaseUrl: "http://optimizer.test",
    fetcher: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return new Response(JSON.stringify(optimizerResult()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  const [first, second] = await Promise.all([startRun(api), startRun(api)]);
  assert.equal(first.status, 202);
  assert.equal(second.status, 202);

  await waitForTerminalStatus(api);
  assert.equal(calls, 1);
});

async function assertProposalRejected(
  assignments: Array<Record<string, unknown>>,
  request = optimizationRequest(),
  expectedCode = "OPTIMIZER_INVALID_ASSIGNMENTS",
) {
  const api = createLocalApp({
    fetcher: async () =>
      new Response(JSON.stringify(optimizerResult(assignments)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  });

  const start = await startRun(api, request);
  assert.equal(start.status, 202);

  const failed = await waitForTerminalStatus(api);
  assert.equal(failed.status, "failed");
  assert.equal(failed.error.code, expectedCode);
}

test("Node rejects optimizer proposals that exceed table capacity", async () => {
  await assertProposalRejected([
    { guestId: GUEST_ID, tableId: TABLE_ID, locked: false, source: "optimizer" },
    { guestId: SECOND_GUEST_ID, tableId: TABLE_ID, locked: false, source: "optimizer" },
  ]);
});

test("Node rejects duplicate guest assignments", async () => {
  await assertProposalRejected([
    { guestId: GUEST_ID, tableId: TABLE_ID, locked: false, source: "optimizer" },
    { guestId: GUEST_ID, tableId: SECOND_TABLE_ID, locked: false, source: "optimizer" },
  ]);
});

test("Node rejects reuse of the same chair", async () => {
  await assertProposalRejected([
    { guestId: GUEST_ID, tableId: TABLE_ID, chairId: CHAIR_ID, locked: false, source: "optimizer" },
    { guestId: SECOND_GUEST_ID, tableId: SECOND_TABLE_ID, chairId: CHAIR_ID, locked: false, source: "optimizer" },
  ]);
});

test("Node rejects assignments for cancelled guests", async () => {
  const request = optimizationRequest();
  request.guests[0] = { id: GUEST_ID, status: "cancelled" };
  await assertProposalRejected([
    { guestId: GUEST_ID, tableId: TABLE_ID, chairId: CHAIR_ID, locked: false, source: "optimizer" },
  ], request);
});

test("Node rejects an optimizer response that moves a locked table assignment", async () => {
  const request = optimizationRequest();
  (request.venue.tables[0] as Record<string, unknown>).locked = true;
  request.existingAssignments = [
    { guestId: GUEST_ID, tableId: TABLE_ID, chairId: CHAIR_ID, locked: false, source: "manual" },
  ];
  await assertProposalRejected([
    { guestId: GUEST_ID, tableId: SECOND_TABLE_ID, chairId: SECOND_CHAIR_ID, locked: false, source: "manual" },
  ], request, "OPTIMIZER_LOCK_NOT_PRESERVED");
});

test("Node requires a chair-locked assignment to retain its original chair", async () => {
  const request = optimizationRequest();
  const firstTable = request.venue.tables[0] as Record<string, unknown>;
  firstTable.capacity = 2;
  const firstTableChairs = firstTable.chairs as Array<Record<string, unknown>>;
  firstTableChairs.push({ id: ALTERNATE_CHAIR_ID, locked: false });
  firstTableChairs[0].locked = true;
  request.existingAssignments = [
    { guestId: GUEST_ID, tableId: TABLE_ID, chairId: CHAIR_ID, locked: false, source: "manual" },
  ];
  await assertProposalRejected([
    { guestId: GUEST_ID, tableId: TABLE_ID, chairId: ALTERNATE_CHAIR_ID, locked: false, source: "manual" },
  ], request, "OPTIMIZER_LOCK_NOT_PRESERVED");
});

test("Node rejects assignments to unknown tables", async () => {
  await assertProposalRejected([
    { guestId: GUEST_ID, tableId: "50000000-0000-4000-8000-000000000199", locked: false, source: "optimizer" },
  ]);
});
