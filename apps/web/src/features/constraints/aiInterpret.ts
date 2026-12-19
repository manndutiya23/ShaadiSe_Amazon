/**
 * Client for `POST /events/{eventId}/ai/interpret-constraint` (frozen route in docs/API_CONTRACT.md).
 *
 * PROPOSED payloads: the contract has no schema or fixture for this route yet. The candidate shape follows the
 * team's open decision M19 (services/optimizer/DECISIONS_TO_CONFIRM.md); the request shape is this client's
 * proposal to Mann. Change both here once the shared `candidate-constraint` schema lands.
 *
 * Bedrock output is untrusted: every candidate is re-checked here against the constraint schema rules and the
 * event's real guests, families and venue objects before the user can approve it. Nothing is applied until the
 * user approves; pending candidates are never sent to the optimizer.
 */
import { CONSTRAINT_INFO, CONSTRAINT_TYPES, type ConstraintPriority, type ConstraintType, type SeatingConstraint } from "../../domain/constraint";
import type { Guest } from "../../domain/guest";
import type { Venue } from "../../domain/venue";

export interface ConversationTurn { role: "user" | "assistant"; text: string; }

/** PROPOSED request body. */
export interface InterpretRequest {
  instruction: string;
  /** Earlier turns, so "put them near the entrance" can resolve "them". */
  conversation: ConversationTurn[];
  /**
   * Guests are still stored in the browser, so the client sends the minimum needed to resolve names.
   * Deliberately excludes accessibility details, dietary preference, notes and gender. Node can drop this field
   * once it stores guests itself.
   */
  context: {
    guests: Array<{ id: string; fullName: string; familyGroupId: string; ageGroup: Guest["ageGroup"]; isVip?: boolean }>;
    venueObjects: Array<{ id: string; type: string; label?: string }>;
  };
}

/** M19 candidate: a pending SeatingConstraint plus how the AI read the instruction. */
export interface CandidateConstraint {
  constraint: SeatingConstraint;
  interpretation: string;
  ambiguities: string[];
  referencedEntities: Array<{ kind: string; id: string; mention?: string }>;
  confidence?: number;
}

export interface InterpretResponse { candidates: CandidateConstraint[]; clarification?: string; }

/** A candidate after the client's own checks. `problems` block approval; the user can still edit or reject. */
export interface CheckedCandidate {
  key: string;
  constraint: SeatingConstraint;
  interpretation: string;
  ambiguities: string[];
  problems: string[];
  /** False when the AI named a rule type the schema does not have. */
  typeValid: boolean;
  confidence?: number;
}

export class AiNotConnectedError extends Error {
  constructor() {
    super("AI interpretation is not connected yet: the API has no /ai/interpret-constraint route. Add rules with the editor or the quick rules instead.");
  }
}

const PRIORITIES: ConstraintPriority[] = ["must", "prefer", "low"];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown, max = 20): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && s.trim().length > 0).map((s) => s.slice(0, 300)).slice(0, max) : []);

export function buildInterpretRequest(instruction: string, conversation: ConversationTurn[], guests: Guest[], venue: Venue | null): InterpretRequest {
  return {
    instruction: instruction.trim().slice(0, 1000),
    conversation: conversation.slice(-10),
    context: {
      guests: guests.filter((g) => g.status === "active").map((g) => ({ id: g.id, fullName: g.fullName, familyGroupId: g.familyGroupId, ageGroup: g.ageGroup, ...(g.isVip ? { isVip: true } : {}) })),
      venueObjects: (venue?.objects ?? []).filter((o) => o.type !== "decoration").map((o) => ({ id: o.id, type: o.type, ...(o.label ? { label: o.label } : {}) })),
    },
  };
}

/** Re-validates one untrusted candidate and normalises it into a pending SeatingConstraint for this event. */
export function checkCandidate(raw: unknown, index: number, ctx: { eventId: string; guests: Guest[]; venue: Venue | null }): CheckedCandidate {
  const problems: string[] = [];
  const c = isRecord(raw) && isRecord(raw.constraint) ? raw.constraint : {};
  const interpretation = isRecord(raw) && typeof raw.interpretation === "string" && raw.interpretation.trim() ? raw.interpretation.trim().slice(0, 500) : "";
  const ambiguities = isRecord(raw) ? strings(raw.ambiguities) : [];
  const confidence = isRecord(raw) && typeof raw.confidence === "number" && raw.confidence >= 0 && raw.confidence <= 1 ? raw.confidence : undefined;

  const type = (CONSTRAINT_TYPES as readonly string[]).includes(c.type as string) ? (c.type as ConstraintType) : null;
  if (!type) problems.push(`Unknown rule type “${String(c.type ?? "missing")}”.`);
  const priority = PRIORITIES.includes(c.priority as ConstraintPriority) ? (c.priority as ConstraintPriority) : "prefer";
  if (!PRIORITIES.includes(c.priority as ConstraintPriority)) problems.push("No valid priority; set Must, Prefer or Nice to have.");

  let subjectType: "guest" | "family_group" = "guest";
  if (c.subjectType === "family_group") subjectType = "family_group";
  else if (c.subjectType !== "guest") problems.push(c.subjectType === "relationship_group" ? "Relationship groups are not supported by the optimizer yet; choose guests or families." : "The rule does not say whether it is about guests or families.");

  const active = ctx.guests.filter((g) => g.status === "active");
  const guestIds = new Set(active.map((g) => g.id));
  const familyIds = new Set(active.map((g) => g.familyGroupId));
  const ids = [...new Set(strings(c.subjectIds, 2000))];
  const known = ids.filter((id) => (subjectType === "guest" ? guestIds.has(id) : familyIds.has(id)));
  if (known.length < ids.length) problems.push(`${ids.length - known.length} referenced ${subjectType === "guest" ? "guest" : "family"} ID(s) do not exist in this event and were dropped.`);
  if (type && known.length < CONSTRAINT_INFO[type].minSubjects) problems.push(`Needs at least ${CONSTRAINT_INFO[type].minSubjects} existing ${subjectType === "guest" ? "guests" : "families"}.`);

  let targetObjectId: string | undefined;
  if (typeof c.targetObjectId === "string" && c.targetObjectId) {
    if (ctx.venue?.objects.some((o) => o.id === c.targetObjectId)) targetObjectId = c.targetObjectId;
    else problems.push("The venue place it refers to does not exist; pick one in Edit.");
  }

  const parameters: Record<string, unknown> = {};
  if (type && isRecord(c.parameters)) {
    const info = CONSTRAINT_INFO[type];
    const distance = info.distanceKey ? c.parameters[info.distanceKey] : undefined;
    if (info.distanceKey && typeof distance === "number" && Number.isFinite(distance) && distance > 0 && distance <= 500) parameters[info.distanceKey] = distance;
    if (info.hasGroupingMode && (c.parameters.mode === "together" || c.parameters.mode === "separate")) parameters.mode = c.parameters.mode;
  }

  const description = typeof c.description === "string" && c.description.trim() ? c.description.trim().slice(0, 500) : interpretation || "AI-proposed rule";
  const now = new Date().toISOString();
  const constraint: SeatingConstraint = {
    id: crypto.randomUUID(), // never trust a server-chosen ID to be unique in this browser's rule list
    eventId: ctx.eventId,
    type: type ?? "keep_together",
    subjectType,
    subjectIds: known,
    ...(targetObjectId ? { targetObjectId } : {}),
    priority,
    source: "ai",
    status: "pending_approval",
    description,
    ...(Object.keys(parameters).length ? { parameters } : {}),
    createdAt: now,
    updatedAt: now,
  };
  return { key: `${index}-${constraint.id}`, constraint, interpretation: interpretation || description, ambiguities, problems, typeValid: type !== null, confidence };
}

export async function interpretInstruction(
  send: (path: string, init?: RequestInit) => Promise<Response>,
  serverEventId: string,
  request: InterpretRequest,
  ctx: { eventId: string; guests: Guest[]; venue: Venue | null },
): Promise<{ candidates: CheckedCandidate[]; clarification?: string }> {
  const response = await send(`/events/${encodeURIComponent(serverEventId)}/ai/interpret-constraint`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  if (response.status === 404 || response.status === 405 || response.status === 501) throw new AiNotConnectedError();
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isRecord(payload) && isRecord(payload.error) && typeof payload.error.message === "string" ? payload.error.message : `The AI interpretation failed (HTTP ${response.status}).`;
    throw new Error(message);
  }
  if (!isRecord(payload) || !Array.isArray(payload.candidates)) throw new Error("The AI interpretation came back in an unexpected format, so nothing was added.");
  const clarification = typeof payload.clarification === "string" && payload.clarification.trim() ? payload.clarification.trim().slice(0, 500) : undefined;
  return { candidates: payload.candidates.slice(0, 10).map((raw, i) => checkCandidate(raw, i, ctx)), clarification };
}
