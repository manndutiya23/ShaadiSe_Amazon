import type { SeatingConstraint } from "../domain/constraint";
import type { SeatingAssignment } from "../features/seating/optimizerClient";
import { call, eventPath, type ApiSend } from "./awsEventApi";

/**
 * Calls to the deployed Node API for one event's seating rules, draft, review,
 * publication and revision history (docs/API_CONTRACT.md, apps/api/src/routes/aws-seating.ts
 * and the constraint routes in aws-event-data.ts). The event ID always comes from the
 * shared event context.
 */

// ---- Seating rules ----------------------------------------------------------

/** POST accepts these; id, eventId and timestamps are server-owned. */
const CONSTRAINT_INPUT_KEYS = ["type", "subjectType", "subjectIds", "targetObjectId", "priority", "source", "status", "description", "parameters"] as const;
/** PATCH accepts the same minus `source`. */
const CONSTRAINT_PATCH_KEYS = ["type", "subjectType", "subjectIds", "targetObjectId", "priority", "status", "description", "parameters"] as const;

function pick(constraint: SeatingConstraint, keys: readonly (keyof SeatingConstraint)[]): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const key of keys) if (constraint[key] !== undefined) body[key] = constraint[key];
  return body;
}

export async function listConstraints(send: ApiSend, eventId: string): Promise<SeatingConstraint[]> {
  const { body } = await call<{ constraints?: SeatingConstraint[] }>(send, `${eventPath(eventId)}/constraints`, undefined, "Could not load the seating rules");
  return Array.isArray(body?.constraints) ? body.constraints : [];
}

/**
 * Creates a rule; the server assigns its ID. The API refuses an AI rule saved straight
 * as active, so an approved AI rule is stored as pending_approval and then activated.
 */
export async function createConstraint(send: ApiSend, eventId: string, constraint: SeatingConstraint): Promise<SeatingConstraint> {
  const activateAfter = constraint.source === "ai" && constraint.status === "active";
  const input = pick(activateAfter ? { ...constraint, status: "pending_approval" } : constraint, CONSTRAINT_INPUT_KEYS);
  const { body } = await call<{ constraint: SeatingConstraint }>(send, `${eventPath(eventId)}/constraints`, { method: "POST", body: JSON.stringify(input) }, "Could not save the seating rule");
  return activateAfter ? updateConstraint(send, eventId, { ...body.constraint, status: "active" }) : body.constraint;
}

export async function updateConstraint(send: ApiSend, eventId: string, constraint: SeatingConstraint): Promise<SeatingConstraint> {
  const { body } = await call<{ constraint: SeatingConstraint }>(
    send, `${eventPath(eventId)}/constraints/${encodeURIComponent(constraint.id)}`,
    { method: "PATCH", body: JSON.stringify(pick(constraint, CONSTRAINT_PATCH_KEYS)) }, "Could not save the seating rule",
  );
  return body.constraint;
}

// ---- Draft, review and publication ------------------------------------------

export type ServerRevisionStatus = "draft" | "review" | "publishing" | "published" | "superseded" | "abandoned";

export interface ValidationIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  affectedGuestIds?: string[];
  affectedTableIds?: string[];
  constraintId?: string;
}

export interface ValidationReport {
  valid: boolean;
  blockers: number;
  warnings: number;
  issues: ValidationIssue[];
  validatedAt: string;
  venueGeometryVersion: number;
}

/** A seating revision as the API stores it. `version` is the optimistic-concurrency counter. */
export interface ServerRevision {
  id: string;
  eventId: string;
  revisionNumber: number;
  status: ServerRevisionStatus;
  venueGeometryVersion: number;
  createdByCognitoSub: string;
  createdAt: string;
  assignmentCount: number;
  version: number;
  locks: { familyGroupIds: string[]; tableIds: string[] };
  sourceOptimizationRunId?: string;
  basedOnRevisionId?: string;
  publishedAt?: string;
  validationReport?: ValidationReport;
}

export interface DraftState {
  draft: ServerRevision | null;
  assignments: SeatingAssignment[];
  lockedGuestIds: string[];
}

function draftState(body: { draft?: ServerRevision | null; assignments?: SeatingAssignment[]; lockedGuestIds?: string[] }): DraftState {
  return { draft: body?.draft ?? null, assignments: Array.isArray(body?.assignments) ? body.assignments : [], lockedGuestIds: Array.isArray(body?.lockedGuestIds) ? body.lockedGuestIds : [] };
}

export async function getDraft(send: ApiSend, eventId: string): Promise<DraftState> {
  const { body } = await call<Parameters<typeof draftState>[0]>(send, `${eventPath(eventId)}/seating/draft`, undefined, "Could not load the seating draft");
  return draftState(body);
}

/**
 * Creates the event's draft. With a run ID it saves that completed optimizer proposal, replacing
 * the current draft explicitly when there is one; without, the API starts it from the published plan.
 */
export async function createDraft(send: ApiSend, eventId: string, optimizationRunId: string | null, replace: ServerRevision | null): Promise<DraftState> {
  const input = optimizationRunId
    ? (replace ? { optimizationRunId, replaceDraftRevisionId: replace.id, expectedDraftVersion: replace.version } : { optimizationRunId })
    : {};
  const { body } = await call<Parameters<typeof draftState>[0]>(send, `${eventPath(eventId)}/seating/draft`, { method: "POST", body: JSON.stringify(input) }, "Could not save the seating draft");
  return draftState(body);
}

export type AssignmentOperation =
  | { type: "move_guest"; guestId: string; targetTableId: string; chairId?: string }
  | { type: "swap_guests"; guestIdA: string; guestIdB: string }
  | { type: "unassign_guest"; guestId: string }
  | { type: "set_guest_lock"; guestId: string; locked: boolean };

/** The API takes at most 50 operations per request. */
export const MAX_OPERATIONS = 50;

export async function patchAssignments(send: ApiSend, eventId: string, draft: ServerRevision, operations: AssignmentOperation[]): Promise<{ draft: ServerRevision; assignments: SeatingAssignment[] }> {
  const { body } = await call<{ draft: ServerRevision; assignments: SeatingAssignment[] }>(
    send, `${eventPath(eventId)}/seating/assignments`,
    { method: "PATCH", body: JSON.stringify({ revisionId: draft.id, expectedVersion: draft.version, operations }) }, "Could not save the seating change",
  );
  return body;
}

export async function validateDraft(send: ApiSend, eventId: string, draft: ServerRevision): Promise<{ revision: ServerRevision; report: ValidationReport }> {
  const { body } = await call<{ revision: ServerRevision; report: ValidationReport }>(
    send, `${eventPath(eventId)}/seating/validate`, { method: "POST", body: JSON.stringify({ expectedVersion: draft.version }) }, "Could not review the draft",
  );
  return body;
}

export async function reopenDraft(send: ApiSend, eventId: string, draft: ServerRevision): Promise<ServerRevision> {
  const { body } = await call<{ draft: ServerRevision }>(
    send, `${eventPath(eventId)}/seating/reopen`, { method: "POST", body: JSON.stringify({ expectedVersion: draft.version }) }, "Could not return the plan to draft",
  );
  return body.draft;
}

export async function publishDraft(send: ApiSend, eventId: string, draft: ServerRevision, acknowledgeWarnings: boolean): Promise<ServerRevision> {
  const { body } = await call<{ revision: ServerRevision }>(
    send, `${eventPath(eventId)}/seating/publish`,
    { method: "POST", body: JSON.stringify({ revisionId: draft.id, expectedVersion: draft.version, ...(acknowledgeWarnings ? { acknowledgeWarnings: true } : {}) }) },
    "Could not publish the plan",
  );
  return body.revision;
}

/** The current published plan (owner or coordinator), or null when nothing is published. */
export async function getPublishedSeating(send: ApiSend, eventId: string): Promise<{ revisionId: string; revisionNumber: number; assignments: SeatingAssignment[] } | null> {
  try {
    const { body } = await call<{ revision?: { id: string; revisionNumber: number }; assignments?: SeatingAssignment[] }>(
      send, `${eventPath(eventId)}/exports/source?source=published`, undefined, "Could not load the published plan",
    );
    if (!body?.revision) return null;
    return { revisionId: body.revision.id, revisionNumber: body.revision.revisionNumber, assignments: Array.isArray(body.assignments) ? body.assignments : [] };
  } catch (caught) {
    if ((caught as { status?: number }).status === 404) return null;
    throw caught;
  }
}

// ---- Revision history (owner only) ------------------------------------------

export interface RevisionList {
  revisions: ServerRevision[];
  currentPublishedRevisionId: string | null;
  activeDraftRevisionId: string | null;
}

export async function listRevisions(send: ApiSend, eventId: string): Promise<RevisionList> {
  const { body } = await call<Partial<RevisionList>>(send, `${eventPath(eventId)}/revisions`, undefined, "Could not load the revision history");
  return {
    revisions: Array.isArray(body?.revisions) ? body.revisions : [],
    currentPublishedRevisionId: body?.currentPublishedRevisionId ?? null,
    activeDraftRevisionId: body?.activeDraftRevisionId ?? null,
  };
}

/** Assignment snapshot of a published or superseded revision. */
export async function getRevisionAssignments(send: ApiSend, eventId: string, revisionId: string): Promise<SeatingAssignment[]> {
  const { body } = await call<{ assignments?: SeatingAssignment[] }>(send, `${eventPath(eventId)}/revisions/${encodeURIComponent(revisionId)}`, undefined, "Could not load that revision");
  return Array.isArray(body?.assignments) ? body.assignments : [];
}

/** Creates a new draft from an earlier published revision; it must be reviewed and published again. */
export async function rollbackToRevision(send: ApiSend, eventId: string, revisionId: string, replace: ServerRevision | null): Promise<DraftState> {
  const input = replace ? { replaceDraftRevisionId: replace.id, expectedDraftVersion: replace.version } : {};
  const { body } = await call<Parameters<typeof draftState>[0]>(
    send, `${eventPath(eventId)}/revisions/${encodeURIComponent(revisionId)}/rollback`, { method: "POST", body: JSON.stringify(input) }, "Could not roll back",
  );
  return draftState(body);
}
