import type { Context, Hono } from "hono";
import type { ApiGatewayEvent, AppEnv } from "../app.js";
import type { AwsEventDataDependencies } from "../aws/aws-event-data-adapters.js";
import { GroqAiError, type AiInterpretInput, type GroqInterpretation } from "../services/groq-constraint-interpreter.js";

type AuthorizeEvent = (context: Context<AppEnv>, eventId: string) => Promise<Response | null>;
type Interpreter = { interpret(input: AiInterpretInput): Promise<GroqInterpretation> };
export type AiInterpretationDependencies = { interpreter: Interpreter; authorize?: AuthorizeEvent };

const MAX_BODY_BYTES = 48 * 1024;
const MAX_GUESTS = 150;
const MAX_VENUE_OBJECTS = 100;
const ALLOWED_VENUE_OBJECT_TYPES = [
  "stage", "mandap", "dance_floor", "entrance", "exit", "walkway",
  "pillar", "buffet", "service_area", "no_placement_zone", "decoration",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}
function isString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
function errorResponse(
  context: Context<AppEnv>,
  status: 400 | 401 | 403 | 404 | 413 | 429 | 502 | 503,
  code: string,
  message: string,
) {
  const requestId = context.get("requestId");
  return context.json({ error: { code, message, details: [] }, requestId }, status, { "X-Request-Id": requestId });
}

function parseRequest(value: unknown): AiInterpretInput | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ["instruction", "conversation", "context"])) return null;
  if (!isString(value.instruction, 1000)) return null;
  if (!Array.isArray(value.conversation) || value.conversation.length > 10) return null;
  if (!value.conversation.every((turn) =>
    isRecord(turn) &&
    hasOnlyKeys(turn, ["role", "text"]) &&
    (turn.role === "user" || turn.role === "assistant") &&
    isString(turn.text, 1000)
  )) return null;

  if (!isRecord(value.context) || !hasOnlyKeys(value.context, ["guests", "venueObjects"])) return null;
  if (!Array.isArray(value.context.guests) || value.context.guests.length === 0 || value.context.guests.length > MAX_GUESTS) return null;
  if (!Array.isArray(value.context.venueObjects) || value.context.venueObjects.length > MAX_VENUE_OBJECTS) return null;

  const guestIds = new Set<string>();
  for (const guest of value.context.guests) {
    if (
      !isRecord(guest) ||
      !hasOnlyKeys(guest, ["id", "fullName", "familyGroupId", "ageGroup", "isVip"]) ||
      !isUuid(guest.id) ||
      guestIds.has(guest.id) ||
      !isString(guest.fullName, 160) ||
      !isString(guest.familyGroupId, 100) ||
      !["child", "adult", "elderly"].includes(String(guest.ageGroup)) ||
      (guest.isVip !== undefined && typeof guest.isVip !== "boolean")
    ) return null;
    guestIds.add(guest.id);
  }

  const objectIds = new Set<string>();
  for (const object of value.context.venueObjects) {
    if (
      !isRecord(object) ||
      !hasOnlyKeys(object, ["id", "type", "label"]) ||
      !isUuid(object.id) ||
      objectIds.has(object.id) ||
      !ALLOWED_VENUE_OBJECT_TYPES.includes(String(object.type)) ||
      (object.label !== undefined && (typeof object.label !== "string" || object.label.length > 100))
    ) return null;
    objectIds.add(object.id);
  }
  return value as unknown as AiInterpretInput;
}

function validateCandidateReferences(result: GroqInterpretation, request: AiInterpretInput): GroqInterpretation {
  const guestIds = new Set(request.context.guests.map((guest) => guest.id));
  const familyIds = new Set(request.context.guests.map((guest) => guest.familyGroupId));
  const objectIds = new Set(request.context.venueObjects.map((object) => object.id));

  const candidates = result.candidates.filter((candidate) => {
    const constraint = candidate.constraint;
    const subjects = constraint.subjectType === "guest" ? guestIds : familyIds;
    if (!constraint.subjectIds.length || !constraint.subjectIds.every((id) => subjects.has(id))) return false;
    if (constraint.targetObjectId !== null && !objectIds.has(constraint.targetObjectId)) return false;
    return candidate.referencedEntities.every((entity) => {
      if (entity.kind === "guest") return guestIds.has(entity.id);
      if (entity.kind === "family_group") return familyIds.has(entity.id);
      return objectIds.has(entity.id);
    });
  });

  if (candidates.length === result.candidates.length) return result;
  return {
    candidates,
    clarification: result.clarification ??
      "One or more suggestions referred to guests, families or venue objects that could not be verified in this event. Those suggestions were omitted.",
  };
}

export function registerAiInterpretationRoutes(api: Hono<AppEnv>, dependencies: AiInterpretationDependencies): void {
  api.post("/events/:eventId/ai/interpret-constraint", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");

    if (dependencies.authorize) {
      const denied = await dependencies.authorize(context, eventId);
      if (denied) return denied;
    }

    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Provide a valid JSON request body.");
    }
    if (Buffer.byteLength(JSON.stringify(body), "utf8") > MAX_BODY_BYTES) {
      return errorResponse(context, 413, "REQUEST_TOO_LARGE", "The AI interpretation context is too large. Reduce the guest list or conversation and retry.");
    }

    const request = parseRequest(body);
    if (!request) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Provide a valid instruction, up to 10 conversation turns, and supported guest/venue context for at most 150 guests.");
    }

    try {
      const result = await dependencies.interpreter.interpret(request);
      return context.json(validateCandidateReferences(result, request));
    } catch (caught) {
      if (caught instanceof GroqAiError) return errorResponse(context, caught.status, caught.code, caught.message);
      return errorResponse(context, 502, "AI_PROVIDER_ERROR", "The AI interpretation could not be completed. Please retry.");
    }
  });
}

/** Build the owner/coordinator check from verified API Gateway claims. */
export function createAwsAiEventAuthorizer(dependencies: Pick<AwsEventDataDependencies, "getItem">): AuthorizeEvent {
  return async (context, eventId) => {
    const event = context.env?.event as ApiGatewayEvent | undefined;
    const claims = event?.requestContext?.authorizer?.jwt?.claims;
    const sub = claims && typeof claims.sub === "string" ? claims.sub : null;
    if (!sub) return errorResponse(context, 401, "UNAUTHENTICATED", "Sign in before accessing this event.");

    const metadata = await dependencies.getItem<Record<string, unknown>>("EVENT#" + eventId, "META");
    if (!metadata || metadata.id !== eventId || typeof metadata.ownerCognitoSub !== "string" || typeof metadata.venueId !== "string") {
      return errorResponse(context, 404, "NOT_FOUND", "The requested event was not found.");
    }
    if (metadata.ownerCognitoSub === sub) return null;

    const membership = await dependencies.getItem<Record<string, unknown>>("EVENT#" + eventId, "MEMBER#" + sub);
    if (membership?.role === "coordinator" && (membership.status === undefined || membership.status === "active")) return null;
    return errorResponse(context, 403, "FORBIDDEN", "You do not have access to this event.");
  };
}
