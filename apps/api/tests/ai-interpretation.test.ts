import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { createGroqConstraintInterpreter, GroqAiError, type AiInterpretInput, type CandidateDraft } from "../src/services/groq-constraint-interpreter.js";
import { registerAiInterpretationRoutes } from "../src/routes/ai-interpretation.js";

const EVENT_ID = "20000000-0000-4000-8000-000000000201";
const GUEST_ID = "10000000-0000-4000-8000-000000000201";
const OBJECT_ID = "40000000-0000-4000-8000-000000000201";

const request: AiInterpretInput = {
  instruction: "Seat Aarav near the entrance.",
  conversation: [],
  context: {
    guests: [{ id: GUEST_ID, fullName: "Aarav Sharma", familyGroupId: "sharma-family", ageGroup: "adult" }],
    venueObjects: [{ id: OBJECT_ID, type: "entrance", label: "Main entrance" }],
  },
};

const candidate: CandidateDraft = {
  constraint: {
    type: "near_entrance",
    subjectType: "guest",
    subjectIds: [GUEST_ID],
    targetObjectId: OBJECT_ID,
    priority: "prefer",
    description: "Aarav Sharma sits near the entrance.",
    parameters: { mode: null, maxDistanceMeters: null, minDistanceMeters: null },
  },
  interpretation: "Seat Aarav Sharma near the main entrance.",
  ambiguities: [],
  referencedEntities: [{ kind: "guest", id: GUEST_ID, mention: "Aarav" }],
  confidence: 0.95,
};

test("Groq interpreter sends strict JSON Schema and parses a valid candidate response", async () => {
  let sentBody: Record<string, unknown> | null = null;
  let sentAuthorization = "";
  const interpreter = createGroqConstraintInterpreter({
    apiKey: () => "test-groq-key",
    model: "openai/gpt-oss-20b",
    fetcher: async (_input, init) => {
      sentAuthorization = new Headers(init?.headers).get("authorization") ?? "";
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ candidates: [candidate], clarification: null }) } }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });

  const result = await interpreter.interpret(request);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].constraint.subjectIds[0], GUEST_ID);
  assert.equal(sentAuthorization, "Bearer test-groq-key");
  const format = sentBody?.response_format as Record<string, unknown>;
  assert.equal(format.type, "json_schema");
  const schema = format.json_schema as Record<string, unknown>;
  assert.equal(schema.strict, true);
  assert.equal(sentBody?.model, "openai/gpt-oss-20b");
});

test("Groq interpreter fails closed when the API key is missing", async () => {
  const interpreter = createGroqConstraintInterpreter({ apiKey: () => undefined });
  await assert.rejects(interpreter.interpret(request), (error: unknown) =>
    error instanceof GroqAiError && error.code === "AI_NOT_CONFIGURED");
});

test("Groq interpreter maps provider rate limits without exposing provider response details", async () => {
  const interpreter = createGroqConstraintInterpreter({
    apiKey: () => "test-groq-key",
    fetcher: async () => new Response("private provider detail", { status: 429 }),
  });
  await assert.rejects(interpreter.interpret(request), (error: unknown) =>
    error instanceof GroqAiError && error.status === 429 && !error.message.includes("private"));
});

test("AI route returns proposed candidates without persisting or activating anything", async () => {
  const app = createApp((api) => registerAiInterpretationRoutes(api, {
    interpreter: { interpret: async () => ({ candidates: [candidate], clarification: null }) },
  }));
  const response = await app.request("/events/" + EVENT_ID + "/ai/interpret-constraint", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  assert.equal(response.status, 200);
  const body = await response.json() as { candidates: Array<{ constraint: Record<string, unknown> }> };
  assert.equal(body.candidates.length, 1);
  assert.equal(body.candidates[0].constraint.status, undefined);
  assert.equal(body.candidates[0].constraint.source, undefined);
});

test("AI route omits proposals that refer to entities outside the supplied event context", async () => {
  const badCandidate = { ...candidate, constraint: { ...candidate.constraint, subjectIds: ["90000000-0000-4000-8000-000000000001"] } };
  const app = createApp((api) => registerAiInterpretationRoutes(api, {
    interpreter: { interpret: async () => ({ candidates: [badCandidate], clarification: null }) },
  }));
  const response = await app.request("/events/" + EVENT_ID + "/ai/interpret-constraint", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  assert.equal(response.status, 200);
  const body = await response.json() as { candidates: unknown[]; clarification?: string };
  assert.equal(body.candidates.length, 0);
  assert.match(body.clarification ?? "", /could not be verified/);
});

test("AI route rejects more than 150 guests before calling the provider", async () => {
  let called = false;
  const app = createApp((api) => registerAiInterpretationRoutes(api, {
    interpreter: { interpret: async () => { called = true; return { candidates: [], clarification: null }; } },
  }));
  const guests = Array.from({ length: 151 }, (_, index) => ({
    id: "10000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
    fullName: "Guest " + String(index + 1),
    familyGroupId: "family-" + String(index + 1),
    ageGroup: "adult",
  }));
  const response = await app.request("/events/" + EVENT_ID + "/ai/interpret-constraint", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...request, context: { ...request.context, guests } }),
  });
  assert.equal(response.status, 400);
  assert.equal(called, false);
});
