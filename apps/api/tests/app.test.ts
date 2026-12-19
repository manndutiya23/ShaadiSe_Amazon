import assert from "node:assert/strict";
import { test } from "node:test";

import { app, createApp } from "../src/app.js";

test("GET /health keeps its response contract and includes a request ID", async () => {
  const api = createApp();
  const response = await api.request("http://localhost/health");

  assert.equal(response.status, 200);
  assert.match(response.headers.get("X-Request-Id") ?? "", /^[0-9a-f-]{36}$/i);

  const body = await response.json();
  assert.equal(body.status, "ok");
  assert.equal(body.service, "shaadise-api");
  assert.equal(typeof body.timestamp, "string");
});

test("each request receives a distinct server-generated request ID", async () => {
  const api = createApp();

  const first = await api.request("http://localhost/health", {
    headers: { "X-Request-Id": "caller-controlled-id" },
  });
  const second = await api.request("http://localhost/health");

  const firstId = first.headers.get("X-Request-Id");
  const secondId = second.headers.get("X-Request-Id");

  assert.ok(firstId);
  assert.ok(secondId);
  assert.notEqual(firstId, "caller-controlled-id");
  assert.notEqual(firstId, secondId);
});

test("unknown routes return the standard 404 envelope", async () => {
  const api = createApp();
  const response = await api.request("http://localhost/not-a-route");
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.equal(body.error.code, "NOT_FOUND");
  assert.equal(body.error.message, "The requested resource was not found.");
  assert.deepEqual(body.error.details, []);
  assert.equal(body.requestId, response.headers.get("X-Request-Id"));
});

test("the Lambda application does not expose the local in-memory optimizer routes", async () => {
  const response = await app.request(
    "http://localhost/events/20000000-0000-4000-8000-000000000101/optimizations",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.equal(body.error.code, "NOT_FOUND");
});

test("unexpected errors are logged but sanitized in the client response", async () => {
  const api = createApp((routes) => {
    routes.get("/_test/throws", () => {
      throw new Error("sensitive internal failure");
    });
  });

  const originalConsoleError = console.error;
  const logLines: string[] = [];
  console.error = (...args: unknown[]) => {
    logLines.push(args.map(String).join(" "));
  };

  let response: Response;
  try {
    response = await api.request("http://localhost/_test/throws");
  } finally {
    console.error = originalConsoleError;
  }

  const responseText = await response.text();
  const body = JSON.parse(responseText) as {
    error: { code: string; message: string; details: unknown[] };
    requestId: string;
  };

  assert.equal(response.status, 500);
  assert.equal(body.error.code, "INTERNAL_SERVER_ERROR");
  assert.equal(body.error.message, "An unexpected error occurred.");
  assert.deepEqual(body.error.details, []);
  assert.equal(body.requestId, response.headers.get("X-Request-Id"));
  assert.equal(responseText.includes("sensitive internal failure"), false);
  assert.ok(logLines.some((line) => line.includes("sensitive internal failure")));
  assert.ok(logLines.some((line) => line.includes(body.requestId)));
});
