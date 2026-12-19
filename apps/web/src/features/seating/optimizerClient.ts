import type { Guest } from "../../domain/guest";
import type { Venue } from "../../domain/venue";

export type OptimizationMode = "family" | "age" | "relationship" | "dietary" | "mixed";
export type OptimizationPhase = "accepted" | "running";

export interface SeatingAssignment { guestId: string; tableId: string; chairId?: string; locked: boolean; source: "optimizer" | "manual" | "imported"; }
export interface OptimizationViolation { constraintId?: string; severity: "error" | "warning" | "compromise"; code: string; message: string; affectedGuestIds?: string[]; affectedTableIds?: string[]; }
export interface OptimizationResult { schemaVersion: "1.0"; optimizationRunId: string; eventId: string; status: "completed" | "infeasible" | "failed"; assignments: SeatingAssignment[]; violations: OptimizationViolation[]; explanations: string[]; changedGuestIds: string[]; metrics?: { assignedCount?: number; unassignedCount?: number; tablesUsed?: number; softPreferenceSatisfaction?: Record<string, number> }; generatedAt: string; }

interface OptimizerGuest { id: string; familyGroupId: string; ageGroup: Guest["ageGroup"]; dietaryPreference: Guest["dietaryPreference"]; relationshipToGuests: Guest["relationshipToGuests"]; status: Guest["status"]; relationshipToCouple?: string; accessibility?: { mobilityAssistance?: boolean; wheelchairAccess?: boolean }; preferredCompanionIds?: string[]; mustNotSitWithGuestIds?: string[]; guardianGuestId?: string; isVip?: boolean; }
export interface OptimizationRequest { schemaVersion: "1.0"; optimizationRunId: string; eventId: string; venueId: string; venueGeometryVersion: number; guestSnapshotVersion: string; constraintSnapshotVersion: string; guests: OptimizerGuest[]; venue: Venue; constraints: []; existingAssignments: SeatingAssignment[]; mode: OptimizationMode; }
interface StartResponse { optimizationRunId: string; eventId: string; status: "accepted" | "running"; statusUrl: string; }
interface RunStatusResponse { optimizationRunId: string; eventId: string; status: "accepted" | "running" | "completed" | "failed"; result?: OptimizationResult; error?: { code: string; message: string }; }

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function getErrorMessage(payload: unknown, fallback: string): string { if (!isRecord(payload)) return fallback; if (isRecord(payload.error) && typeof payload.error.message === "string") return payload.error.message; return fallback; }

export function buildOptimizationRequest(args: { eventId: string; venue: Venue; guests: Guest[]; mode: OptimizationMode; existingAssignments: SeatingAssignment[]; }): OptimizationRequest {
  const optimizationRunId = crypto.randomUUID();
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

  return { schemaVersion: "1.0", optimizationRunId, eventId: args.eventId, venueId: args.venue.id, venueGeometryVersion: args.venue.geometryVersion, guestSnapshotVersion: snapshotVersion, constraintSnapshotVersion: snapshotVersion, guests, venue: args.venue, constraints: [], existingAssignments, mode: args.mode };
}

export async function runOptimization(request: OptimizationRequest, onPhase?: (phase: OptimizationPhase) => void): Promise<OptimizationResult> {
  const basePath = `/api/events/${encodeURIComponent(request.eventId)}/optimizations`;
  const startResponse = await fetch(basePath, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
  const startPayload: unknown = await startResponse.json().catch(() => null);
  if (!startResponse.ok || !isRecord(startPayload)) throw new Error(getErrorMessage(startPayload, "Could not start the seating optimization."));
  if (typeof startPayload.optimizationRunId !== "string" || typeof startPayload.eventId !== "string" || typeof startPayload.statusUrl !== "string" || !startPayload.statusUrl.startsWith("/events/")) throw new Error("The API returned an invalid optimization run reference.");
  const start = startPayload as unknown as StartResponse;
  if (start.optimizationRunId !== request.optimizationRunId || start.eventId !== request.eventId) throw new Error("The API returned a run reference for a different event or request.");
  onPhase?.("accepted");
  const statusPath = `/api${start.statusUrl}`;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 450));
    const response = await fetch(statusPath, { headers: { Accept: "application/json" } });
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
