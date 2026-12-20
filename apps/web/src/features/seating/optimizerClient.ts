import type { SeatingConstraint } from "../../domain/constraint";
import type { Guest } from "../../domain/guest";
import type { Venue } from "../../domain/venue";

export type OptimizationMode = "family" | "age" | "relationship" | "dietary" | "mixed";
export type OptimizationPhase = "accepted" | "running";

export interface SeatingAssignment { guestId: string; tableId: string; chairId?: string; locked: boolean; source: "optimizer" | "manual" | "imported"; }
export interface OptimizationViolation { constraintId?: string; severity: "error" | "warning" | "compromise"; code: string; message: string; affectedGuestIds?: string[]; affectedTableIds?: string[]; }
export interface OptimizationResult { schemaVersion: "1.0"; optimizationRunId: string; eventId: string; status: "completed" | "infeasible" | "failed"; assignments: SeatingAssignment[]; violations: OptimizationViolation[]; explanations: string[]; changedGuestIds: string[]; metrics?: { assignedCount?: number; unassignedCount?: number; tablesUsed?: number; softPreferenceSatisfaction?: Record<string, number> }; generatedAt: string; }

interface OptimizerGuest { id: string; familyGroupId: string; ageGroup: Guest["ageGroup"]; dietaryPreference: Guest["dietaryPreference"]; relationshipToGuests: Guest["relationshipToGuests"]; status: Guest["status"]; relationshipToCouple?: string; accessibility?: { mobilityAssistance?: boolean; wheelchairAccess?: boolean }; preferredCompanionIds?: string[]; mustNotSitWithGuestIds?: string[]; guardianGuestId?: string; isVip?: boolean; }
export interface OptimizationRequest { schemaVersion: "1.0"; optimizationRunId: string; eventId: string; venueId: string; venueGeometryVersion: number; guestSnapshotVersion: string; constraintSnapshotVersion: string; guests: OptimizerGuest[]; venue: Venue; constraints: SeatingConstraint[]; existingAssignments: SeatingAssignment[]; mode: OptimizationMode; }
interface StartResponse { optimizationRunId: string; eventId: string; status: "accepted" | "running"; statusUrl: string; }
interface RunStatusResponse { optimizationRunId: string; eventId: string; status: "accepted" | "running" | "completed" | "failed"; result?: OptimizationResult; error?: { code: string; message: string }; }

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function getErrorMessage(payload: unknown, fallback: string): string { if (!isRecord(payload)) return fallback; if (isRecord(payload.error) && typeof payload.error.message === "string") return payload.error.message; return fallback; }

export type ApiSend = (path: string, init?: RequestInit) => Promise<Response>;

export function buildOptimizationRequest(args: {
  eventId: string;
  /** Event ID on the server when it differs from the local one (the deployed API gives each user their own event). */
  requestEventId?: string;
  venue: Venue;
  guests: Guest[];
  mode: OptimizationMode;
  constraints: SeatingConstraint[];
  existingAssignments: SeatingAssignment[];
}): OptimizationRequest {
  const optimizationRunId = crypto.randomUUID();
  const targetEventId = args.requestEventId ?? args.eventId;
  const snapshotVersion = `local-${optimizationRunId}`;
  // Project only schema-approved fields. Proposed frontend-only gender and private notes are never sent.
  const guests: OptimizerGuest[] = args.guests.map((guest) => ({
    id: guest.id, familyGroupId: guest.familyGroupId, ageGroup: guest.ageGroup,
    dietaryPreference: guest.dietaryPreference, relationshipToGuests: guest.relationshipToGuests, status: guest.status,
    ...(guest.relationshipToCouple ? { relationshipToCouple: guest.relationshipToCouple } : {}),
    ...(guest.accessibility ? { accessibility: { ...(guest.accessibility.mobilityAssistance !== undefined ? { mobilityAssistance: guest.accessibility.mobilityAssistance } : {}), ...(guest.accessibility.wheelchairAccess !== undefined ? { wheelchairAccess: guest.accessibility.wheelchairAccess } : {}) } } : {}),
    ...(guest.preferredCompanionIds?.length ? { preferredCompanionIds: guest.preferredCompanionIds } : {}),
    ...(guest.mustNotSitWithGuestIds?.length ? { mustNotSitWithGuestIds: guest.mustNotSitWithGuestIds } : {}),
    ...(guest.guardianGuestId ? { guardianGuestId: guest.guardianGuestId } : {}), ...(guest.isVip ? { isVip: true } : {}),
  }));
  // Table shape/capacity edits can regenerate chair IDs in the venue store.
  // Keep guest/table locks, but omit only chair references that no longer exist.
  const tablesById = new Map(args.venue.tables.map((table) => [table.id, table]));
  const existingAssignments = args.existingAssignments.map((assignment) => {
    const table = tablesById.get(assignment.tableId);
    if (!assignment.chairId || !table || table.chairs.some((chair) => chair.id === assignment.chairId)) {
      return assignment;
    }
    return {
      guestId: assignment.guestId,
      tableId: assignment.tableId,
      locked: assignment.locked,
      source: assignment.source,
    };
  });

  // Send active and disabled rules alike: the optimizer only applies `active` ones and counts the rest.
  // Rules that point at a venue object which has since been deleted lose that target, so the optimizer falls back
  // to its default target (for example the nearest entrance) instead of skipping the rule.
  const objectIds = new Set(args.venue.objects.map((o) => o.id));
  const constraints = args.constraints
    // Rules still waiting for approval (AI proposals) are never sent.
    .filter((c) => c.eventId === args.eventId && c.status !== "rejected" && c.status !== "pending_approval")
    .map((c) => (c.targetObjectId && !objectIds.has(c.targetObjectId) ? (({ targetObjectId: _dropped, ...rest }) => rest)(c) : c))
    .map((c) => ({ ...c, eventId: targetEventId }));

  return { schemaVersion: "1.0", optimizationRunId, eventId: targetEventId, venueId: args.venue.id, venueGeometryVersion: args.venue.geometryVersion, guestSnapshotVersion: snapshotVersion, constraintSnapshotVersion: snapshotVersion, guests, venue: { ...args.venue, eventId: targetEventId }, constraints, existingAssignments, mode: args.mode };
}

/**
 * The deployed API only runs optimizations for events the signed-in user owns. Creates (or re-reads) the event,
 * and returns its ID. One event per user and venue, remembered in this browser.
 */
export async function ensureAwsEvent(send: ApiSend, args: { userSub: string; venueId: string; name: string }): Promise<string> {
  const key = `shaadise.web.awsEvent.${args.userSub}.${args.venueId}`;
  const selectedKey = `shaadise.web.selectedCoordinatorEvent.${args.userSub}`;

  // Reuse a locally remembered owner event first. A coordinator's attempt to
  // PUT an event they do not own returns 403, after which we resolve membership.
  let eventId = localStorage.getItem(key);
  if (eventId) {
    const response = await send(`/events/${encodeURIComponent(eventId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: args.name.slice(0, 120), venueId: args.venueId }),
    });
    if (response.ok) return eventId;
    if (response.status === 409) localStorage.removeItem(key);
    else if (response.status === 401) throw new Error("The AWS API did not accept the sign-in. Sign in again.");
    else if (response.status !== 403) {
      const payload: unknown = await response.json().catch(() => null);
      throw new Error(getErrorMessage(payload, `Could not access the AWS event (HTTP ${response.status}).`));
    }
  }

  const membershipResponse = await send("/me/events", { headers: { Accept: "application/json" } });
  if (membershipResponse.ok) {
    const payload: unknown = await membershipResponse.json().catch(() => null);
    if (!isRecord(payload) || typeof payload.hasMembershipHistory !== "boolean" || !Array.isArray(payload.events)) {
      throw new Error("The AWS API returned an invalid membership response. Refresh the API deployment and retry.");
    }
    if (payload.hasMembershipHistory) {
      const events = payload.events.filter((value): value is Record<string, unknown> =>
        isRecord(value) && typeof value.eventId === "string" && value.role === "coordinator"
      );
      if (events.length === 0) {
        throw new Error("Your coordinator access has been revoked or no active event is assigned to this account. Ask the event owner to invite you again.");
      }
      const remembered = localStorage.getItem(selectedKey);
      const selected = events.find((value) => value.eventId === remembered) ?? events[0];
      localStorage.setItem(selectedKey, String(selected.eventId));
      return String(selected.eventId);
    }
  } else if (membershipResponse.status === 401) {
    throw new Error("The AWS API did not accept the sign-in. Sign in again.");
  } else if (membershipResponse.status !== 404) {
    const payload: unknown = await membershipResponse.json().catch(() => null);
    throw new Error(getErrorMessage(payload, `Could not resolve event membership (HTTP ${membershipResponse.status}).`));
  }

  // No coordinator membership history means this is an owner/new account.
  // Do not create an owner event for an identity with revoked memberships.
  for (let attempt = 0; attempt < 2; attempt++) {
    eventId = localStorage.getItem(key) ?? crypto.randomUUID();
    localStorage.setItem(key, eventId);
    const response = await send(`/events/${encodeURIComponent(eventId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: args.name.slice(0, 120), venueId: args.venueId }),
    });
    if (response.ok) return eventId;
    const payload: unknown = await response.json().catch(() => null);
    if (response.status === 409) { localStorage.removeItem(key); continue; }
    if (response.status === 401) throw new Error("The AWS API did not accept the sign-in. Sign in again.");
    throw new Error(getErrorMessage(payload, `Could not create the event on the AWS API (HTTP ${response.status}).`));
  }
  throw new Error("Could not create an event on the AWS API.");
}

export async function runOptimization(request: OptimizationRequest, send: ApiSend, onPhase?: (phase: OptimizationPhase) => void): Promise<OptimizationResult> {
  const basePath = `/events/${encodeURIComponent(request.eventId)}/optimizations`;
  const startResponse = await send(basePath, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
  const startPayload: unknown = await startResponse.json().catch(() => null);
  if (!startResponse.ok || !isRecord(startPayload)) throw new Error(getErrorMessage(startPayload, "Could not start the seating optimization."));
  if (typeof startPayload.optimizationRunId !== "string" || typeof startPayload.eventId !== "string" || typeof startPayload.statusUrl !== "string" || !startPayload.statusUrl.startsWith("/events/")) throw new Error("The API returned an invalid optimization run reference.");
  const start = startPayload as unknown as StartResponse;
  if (start.optimizationRunId !== request.optimizationRunId || start.eventId !== request.eventId) throw new Error("The API returned a run reference for a different event or request.");
  onPhase?.("accepted");
  const statusPath = start.statusUrl;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    const response = await send(statusPath, { headers: { Accept: "application/json" } });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok || !isRecord(payload)) throw new Error(getErrorMessage(payload, "Could not read the optimization status."));
    const status = payload as unknown as RunStatusResponse;
    if (status.optimizationRunId !== request.optimizationRunId || status.eventId !== request.eventId) throw new Error("The API returned a status record for a different optimization run.");
    if (status.status === "accepted" || status.status === "running") { onPhase?.("running"); continue; }
    if (status.status === "failed") throw new Error(status.error?.message ?? "The seating optimizer could not complete this run.");
    if (!status.result) throw new Error("The optimization completed without returning a seating proposal.");
    if (status.result.status === "failed") throw new Error("The optimizer returned a failed proposal. Check the run details and retry.");
    return status.result;
  }
  throw new Error("The seating optimizer did not finish within two minutes. Check the local services and retry.");
}
