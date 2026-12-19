import assert from "node:assert/strict";
import { test } from "node:test";

import { createLocalApp } from "../src/local-app.js";

const EVENT_ID = "20000000-0000-4000-8000-000000000101";
const RUN_ID = "80000000-0000-4000-8000-000000000101";

function optimizationRequest() {
  return {
    schemaVersion: "1.0",
    optimizationRunId: RUN_ID,
    eventId: EVENT_ID,
    venueId: "30000000-0000-4000-8000-000000000101",
    venueGeometryVersion: 1,
    guestSnapshotVersion: "guests-v1",
    constraintSnapshotVersion: "constraints-v1",
    guests: [{ id: "10000000-0000-4000-8000-000000000101" }],
    venue: { id: "30000000-0000-4000-8000-000000000101" },
    constraints: [],
    existingAssignments: [],
    mode: "mixed",
  };
}

function optimizerResult() {
  return {
    schemaVersion: "1.0",
    optimizationRunId: RUN_ID,
    eventId: EVENT_ID,
    status: "completed",
    assignments: [],
    violations: [],
    explanations: ["Synthetic test result"],
    changedGuestIds: [],
    metrics: { assignedCount: 0, unassignedCount: 0, tablesUsed: 0 },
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

  const start = await api.request(`http://localhost/events/${EVENT_ID}/optimizations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(optimizationRequest()),
  });
  const startBody = await start.json();

  assert.equal(start.status, 202);
  assert.equal(startBody.optimizationRunId, RUN_ID);
  assert.equal(startBody.eventId, EVENT_ID);
  assert.equal(startBody.status, "accepted");
  assert.equal(
    startBody.statusUrl,
    `/events/${EVENT_ID}/optimizations/${RUN_ID}`,
  );
  assert.equal(start.headers.get("Location"), startBody.statusUrl);

  const completed = await waitForTerminalStatus(api);
  assert.equal(completed.status, "completed");
  assert.equal(completed.result.optimizationRunId, RUN_ID);
  assert.equal(completed.result.eventId, EVENT_ID);
  assert.equal(calls, 1);
});

test("POST rejects a request whose eventId does not match the route", async () => {
  const api = createLocalApp({
    fetcher: async () => {
      throw new Error("The optimizer must not be called.");
    },
  });
  const body = { ...optimizationRequest(), eventId: "different-event" };

  const response = await api.request(`http://localhost/events/${EVENT_ID}/optimizations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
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

  const start = await api.request(`http://localhost/events/${EVENT_ID}/optimizations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(optimizationRequest()),
  });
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

  const request = () =>
    api.request(`http://localhost/events/${EVENT_ID}/optimizations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(optimizationRequest()),
    });

  const [first, second] = await Promise.all([request(), request()]);
  assert.equal(first.status, 202);
  assert.equal(second.status, 202);

  await waitForTerminalStatus(api);
  assert.equal(calls, 1);
});
