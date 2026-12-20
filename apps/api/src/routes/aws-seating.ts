import { randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import type { AppEnv } from "../app.js";
import type { AwsSeatingDependencies, AwsSeatingWrite } from "../aws/aws-seating-adapters.js";

type JsonRecord = Record<string, unknown>;
type Principal = { sub: string };
type EventRecord = { id: string; ownerCognitoSub: string; venueId: string; status?: string };
type AuthorizedEvent = { principal: Principal; event: EventRecord; role: "owner" | "coordinator" };
type Stored<T> = { PK: string; SK: string; entityType: string; data: T };
type Guest = JsonRecord & { id: string; eventId: string; fullName: string; familyGroupId: string; status: "active" | "cancelled" };
type VenueTable = JsonRecord & { id: string; label: string; capacity: number; locked: boolean; chairs: JsonRecord[] };
type Venue = JsonRecord & { id: string; eventId: string; geometryVersion: number; tables: VenueTable[]; objects: JsonRecord[] };
type Assignment = { guestId: string; tableId: string; chairId?: string; locked: boolean; source: "optimizer" | "manual" | "imported" };
type Locks = { familyGroupIds: string[]; tableIds: string[] };
type Revision = {
  id: string; eventId: string; revisionNumber: number; status: "draft" | "review" | "publishing" | "published" | "superseded" | "abandoned";
  venueGeometryVersion: number; createdByCognitoSub: string; createdAt: string; assignmentCount: number;
  version: number; locks: Locks; sourceOptimizationRunId?: string; basedOnRevisionId?: string;
  publishedAt?: string; warningsAcknowledgedAt?: string; warningsAcknowledgedByCognitoSub?: string;
  validationReport?: ValidationReport;
};
type ValidationIssue = {
  severity: "error" | "warning"; code: string; message: string;
  affectedGuestIds?: string[]; affectedTableIds?: string[]; constraintId?: string;
};
type ValidationReport = {
  valid: boolean; blockers: number; warnings: number; issues: ValidationIssue[];
  validatedAt: string; venueGeometryVersion: number;
};
type SeatingState = {
  eventId: string; activeDraftRevisionId: string | null; activeDraftRevisionKey: string | null;
  currentPublishedRevisionId: string | null; currentPublishedRevisionKey: string | null;
  nextRevisionNumber: number; version: number; updatedAt: string;
};

const MAX_ASSIGNMENTS = 2000;
const MAX_OPERATIONS = 50;
const MAX_TXN_ACTIONS = 100;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function onlyKeys(value: JsonRecord, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}
function principal(context: Context<AppEnv>): Principal | null {
  const event = context.env?.event as import("../app.js").ApiGatewayEvent | undefined;
  const sub = event?.requestContext?.authorizer?.jwt?.claims?.sub;
  return typeof sub === "string" && sub.length > 0 ? { sub } : null;
}
function error(context: Context<AppEnv>, status: 400 | 401 | 403 | 404 | 409 | 413 | 503, code: string, message: string) {
  const requestId = context.get("requestId");
  return context.json({ error: { code, message, details: [] }, requestId }, status, { "X-Request-Id": requestId });
}
function isResponse(value: AuthorizedEvent | Response): value is Response { return value instanceof Response; }
function domain<T>(item: Stored<T> | null): T | null {
  return item && isRecord(item.data) ? item.data as T : null;
}
async function authorize(context: Context<AppEnv>, eventId: string, deps: AwsSeatingDependencies, ownerOnly = false): Promise<AuthorizedEvent | Response> {
  const user = principal(context);
  if (!user) return error(context, 401, "UNAUTHENTICATED", "Sign in before accessing this event.");
  const event = await deps.getItem<JsonRecord>(`EVENT#${eventId}`, "META");
  if (!event || event.id !== eventId || typeof event.ownerCognitoSub !== "string" || typeof event.venueId !== "string") {
    return error(context, 404, "NOT_FOUND", "The requested event was not found.");
  }
  const authorizedEvent: EventRecord = { id: eventId, ownerCognitoSub: event.ownerCognitoSub, venueId: event.venueId, status: typeof event.status === "string" ? event.status : undefined };
  if (event.ownerCognitoSub === user.sub) return { principal: user, event: authorizedEvent, role: "owner" };
  if (ownerOnly) return error(context, 403, "FORBIDDEN", "Only the event owner can perform this operation.");
  const membership = await deps.getItem<JsonRecord>(`EVENT#${eventId}`, `MEMBER#${user.sub}`);
  if (membership?.role === "coordinator" && (membership.status === undefined || membership.status === "active")) return { principal: user, event: authorizedEvent, role: "coordinator" };
  return error(context, 403, "FORBIDDEN", "You do not have access to this event.");
}
function stateItem(eventId: string, state: SeatingState) {
  return { PK: `EVENT#${eventId}`, SK: "SEATING#STATE", entityType: "SEATING_STATE", data: state };
}
function revisionKey(revisionNumber: number, revisionId: string): string {
  return `REVISION#${String(revisionNumber).padStart(6, "0")}#${revisionId}`;
}
function revisionItem(eventId: string, revision: Revision) {
  return { PK: `EVENT#${eventId}`, SK: revisionKey(revision.revisionNumber, revision.id), entityType: "PLAN_REVISION", data: revision };
}
function draftAssignmentKey(revisionId: string, guestId: string) {
  return `ASSIGNMENT#DRAFT#${revisionId}#${guestId}`;
}
function publishedAssignmentKey(revisionId: string, guestId: string) {
  return `ASSIGNMENT#${revisionId}#${guestId}`;
}
function assignmentItem(eventId: string, revisionId: string, assignment: Assignment, draft = true) {
  return {
    PK: `EVENT#${eventId}`,
    SK: draft ? draftAssignmentKey(revisionId, assignment.guestId) : publishedAssignmentKey(revisionId, assignment.guestId),
    entityType: "SEATING_ASSIGNMENT",
    data: assignment,
  };
}
async function allByPrefix<T extends Record<string, unknown>>(deps: AwsSeatingDependencies, eventId: string, prefix: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: { PK: string; SK: string } | undefined;
  do {
    const page = await deps.queryItems<T>(`EVENT#${eventId}`, prefix, 100, cursor);
    items.push(...page.items);
    cursor = page.lastEvaluatedKey;
  } while (cursor);
  return items;
}
async function readState(deps: AwsSeatingDependencies, eventId: string): Promise<SeatingState | null> {
  const item = await deps.getItem<Stored<SeatingState>>(`EVENT#${eventId}`, "SEATING#STATE");
  return domain(item);
}
async function readRevision(deps: AwsSeatingDependencies, eventId: string, key: string | null): Promise<{ revision: Revision; key: string } | null> {
  if (!key) return null;
  const item = await deps.getItem<Stored<Revision>>(`EVENT#${eventId}`, key);
  const revision = domain(item);
  return revision ? { revision, key } : null;
}
async function readAssignments(deps: AwsSeatingDependencies, eventId: string, revisionId: string, draft = true): Promise<Assignment[]> {
  const prefix = draft ? `ASSIGNMENT#DRAFT#${revisionId}#` : `ASSIGNMENT#${revisionId}#`;
  const items = await allByPrefix<Stored<Assignment>>(deps, eventId, prefix);
  return items.map((item) => domain(item)).filter((value): value is Assignment => value !== null);
}
async function loadGuests(deps: AwsSeatingDependencies, eventId: string): Promise<Guest[]> {
  const items = await allByPrefix<Stored<Guest>>(deps, eventId, "GUEST#");
  return items.map((item) => domain(item)).filter((value): value is Guest => value !== null);
}
async function loadVenue(deps: AwsSeatingDependencies, eventId: string, venueId: string): Promise<Venue | null> {
  const item = await deps.getItem<Stored<Venue>>(`EVENT#${eventId}`, `VENUE#${venueId}`);
  return domain(item);
}
function isAssignment(value: unknown): value is Assignment {
  return isRecord(value) && onlyKeys(value, ["guestId", "tableId", "chairId", "locked", "source"]) &&
    isUuid(value.guestId) && isUuid(value.tableId) &&
    (value.chairId === undefined || isUuid(value.chairId)) &&
    typeof value.locked === "boolean" && ["optimizer", "manual", "imported"].includes(String(value.source));
}
function validatePlan(assignments: Assignment[], guests: Guest[], venue: Venue): string | null {
  if (assignments.length > MAX_ASSIGNMENTS || assignments.some((item) => !isAssignment(item))) return "The seating plan contains invalid assignments.";
  const guestsById = new Map(guests.map((guest) => [guest.id, guest]));
  const tablesById = new Map(venue.tables.map((table) => [table.id, table]));
  const seenGuests = new Set<string>();
  const chairUse = new Set<string>();
  const counts = new Map<string, number>();
  for (const assignment of assignments) {
    if (seenGuests.has(assignment.guestId)) return "A guest cannot be assigned more than once.";
    seenGuests.add(assignment.guestId);
    const guest = guestsById.get(assignment.guestId);
    if (!guest || guest.status !== "active") return "An assignment references a missing or inactive guest.";
    const table = tablesById.get(assignment.tableId);
    if (!table) return "An assignment references a table outside the current venue.";
    counts.set(table.id, (counts.get(table.id) ?? 0) + 1);
    if (assignment.chairId) {
      const chair = table.chairs.find((item) => item.id === assignment.chairId);
      if (!chair) return "An assigned chair does not belong to its table.";
      if (chair.locked === true) return "An assignment uses a chair that is locked in the venue geometry.";
      const key = `${table.id}#${assignment.chairId}`;
      if (chairUse.has(key)) return "A chair cannot be assigned to more than one guest.";
      chairUse.add(key);
    }
  }
  for (const [tableId, count] of counts) {
    const table = tablesById.get(tableId)!;
    if (count > table.capacity) return `${table.label} exceeds its capacity of ${table.capacity}.`;
  }
  return null;
}
function isLocked(assignment: Assignment, guest: Guest, revision: Revision, venue: Venue): boolean {
  const table = venue.tables.find((item) => item.id === assignment.tableId);
  const chair = table?.chairs.find((item) => item.id === assignment.chairId);
  return assignment.locked || revision.locks.familyGroupIds.includes(guest.familyGroupId) ||
    revision.locks.tableIds.includes(assignment.tableId) || table?.locked === true || chair?.locked === true;
}
function publicDraft(revision: Revision, assignments: Assignment[], guests: Guest[]) {
  const guestById = new Map(guests.map((guest) => [guest.id, guest]));
  const lockedGuestIds = assignments.filter((assignment) => {
    const guest = guestById.get(assignment.guestId);
    return guest ? assignment.locked || revision.locks.familyGroupIds.includes(guest.familyGroupId) ||
      revision.locks.tableIds.includes(assignment.tableId) : assignment.locked;
  }).map((assignment) => assignment.guestId);
  return { draft: revision, assignments, locks: revision.locks, lockedGuestIds };
}
function getChairForTable(table: VenueTable, current: Assignment[], ignoreGuestIds: Set<string>): string | undefined {
  if (table.chairs.length === 0) return undefined;
  const used = new Set(current.filter((item) => item.tableId === table.id && item.chairId && !ignoreGuestIds.has(item.guestId)).map((item) => item.chairId));
  return table.chairs.find((chair) => typeof chair.id === "string" && !used.has(chair.id) && chair.locked !== true)?.id as string | undefined;
}
function actionsForDraftUpdate(
  eventId: string, previous: Assignment[], next: Assignment[], revision: Revision, expectedVersion: number,
): AwsSeatingWrite[] {
  const previousByGuest = new Map(previous.map((item) => [item.guestId, item]));
  const nextByGuest = new Map(next.map((item) => [item.guestId, item]));
  const changed = new Set<string>();
  for (const [id, item] of nextByGuest) {
    if (JSON.stringify(previousByGuest.get(id)) !== JSON.stringify(item)) changed.add(id);
  }
  for (const id of previousByGuest.keys()) if (!nextByGuest.has(id)) changed.add(id);
  const updatedRevision: Revision = { ...revision, assignmentCount: next.length, version: expectedVersion + 1 };
  const writes: AwsSeatingWrite[] = [
    { kind: "put", item: revisionItem(eventId, updatedRevision), condition: { kind: "version", expected: expectedVersion } },
  ];
  for (const id of changed) {
    const assignment = nextByGuest.get(id);
    if (assignment) writes.push({ kind: "put", item: assignmentItem(eventId, revision.id, assignment) });
    else writes.push({ kind: "delete", key: { PK: `EVENT#${eventId}`, SK: draftAssignmentKey(revision.id, id) } });
  }
  return writes;
}


async function loadConstraints(deps: AwsSeatingDependencies, eventId: string): Promise<JsonRecord[]> {
  const items = await allByPrefix<Stored<JsonRecord>>(deps, eventId, "CONSTRAINT#");
  return items.map((item) => domain(item)).filter((value): value is JsonRecord => value !== null && value.status === "active");
}
function constraintGuestIds(constraint: JsonRecord, guests: Guest[]): string[] | null {
  const ids = Array.isArray(constraint.subjectIds) ? constraint.subjectIds.filter((id): id is string => typeof id === "string") : [];
  if (constraint.subjectType === "guest") return ids;
  if (constraint.subjectType === "family_group") return guests.filter((guest) => ids.includes(guest.familyGroupId)).map((guest) => guest.id);
  return null;
}
function positionOf(value: unknown): { x: number; y: number } | null {
  if (!isRecord(value) || typeof value.x !== "number" || typeof value.y !== "number") return null;
  return { x: value.x, y: value.y };
}
function rectOf(value: JsonRecord): { x: number; y: number; width: number; height: number } | null {
  const position = positionOf(value.position);
  if (!position || !isRecord(value.dimensions) || typeof value.dimensions.width !== "number" || typeof value.dimensions.height !== "number") return null;
  return { ...position, width: value.dimensions.width, height: value.dimensions.height };
}
function overlaps(a: {x:number;y:number;width:number;height:number}, b: {x:number;y:number;width:number;height:number}): boolean {
  return Math.abs(a.x - b.x) * 2 < a.width + b.width && Math.abs(a.y - b.y) * 2 < a.height + b.height;
}
function makeValidationReport(revision: Revision, assignments: Assignment[], guests: Guest[], venue: Venue, constraints: JsonRecord[], validatedAt: string): ValidationReport {
  const issues: ValidationIssue[] = [];
  const add = (severity: "error" | "warning", code: string, message: string, extra: Partial<ValidationIssue> = {}) =>
    issues.push({ severity, code, message, ...extra });
  const structural = validatePlan(assignments, guests, venue);
  if (structural) add("error", "INVALID_ASSIGNMENTS", structural);
  if (assignments.length !== revision.assignmentCount) add("error", "ASSIGNMENT_COUNT_MISMATCH",
    "The stored assignment rows do not match the draft revision assignment count.");
  const assigned = new Set(assignments.map((item) => item.guestId));
  const unassigned = guests.filter((guest) => guest.status === "active" && !assigned.has(guest.id));
  if (unassigned.length) add("error", "ACTIVE_GUESTS_UNASSIGNED", `${unassigned.length} active guest(s) do not have a table assignment.`,
    { affectedGuestIds: unassigned.slice(0, 100).map((guest) => guest.id) });
  if (revision.venueGeometryVersion !== venue.geometryVersion) add("error", "VENUE_GEOMETRY_STALE",
    `The draft uses venue geometry version ${revision.venueGeometryVersion}; current version is ${venue.geometryVersion}.`);

  const guestById = new Map(guests.map((guest) => [guest.id, guest]));
  const byGuest = new Map(assignments.map((assignment) => [assignment.guestId, assignment]));
  const tables = new Map(venue.tables.map((table) => [table.id, table]));
  for (const constraint of constraints) {
    const severity = constraint.priority === "must" ? "error" : "warning";
    const ids = constraintGuestIds(constraint, guests);
    if (!ids || !ids.length || ids.some((id) => !guestById.has(id))) {
      add(severity, "CONSTRAINT_SUBJECT_UNRESOLVED", "A constraint subject cannot be resolved to event guests; review its scope.",
        { constraintId: String(constraint.id ?? "") });
      continue;
    }
    const assignedTables = ids.map((id) => byGuest.get(id)?.tableId).filter((id): id is string => typeof id === "string");
    if (constraint.type === "keep_together" && (assignedTables.length !== ids.length || new Set(assignedTables).size > 1)) {
      add(severity, "KEEP_TOGETHER_CONFLICT", "Guests in a keep-together group are not all seated at one table.",
        { affectedGuestIds: ids, affectedTableIds: [...new Set(assignedTables)], constraintId: String(constraint.id ?? "") });
    } else if (constraint.type === "keep_apart" && new Set(assignedTables).size < assignedTables.length) {
      add(severity, "KEEP_APART_CONFLICT", "Guests in a keep-apart group share a table.",
        { affectedGuestIds: ids, affectedTableIds: [...new Set(assignedTables)], constraintId: String(constraint.id ?? "") });
    } else if (constraint.type === "near_entrance" || constraint.type === "near_stage") {
      const targetId = typeof constraint.targetObjectId === "string" ? constraint.targetObjectId : undefined;
      const target = venue.objects.find((object) => targetId ? object.id === targetId :
        constraint.type === "near_entrance" ? object.type === "entrance" : object.type === "stage");
      const targetPosition = target ? positionOf(target.position) : null;
      const parameters = isRecord(constraint.parameters) ? constraint.parameters : {};
      const maxDistance = typeof parameters.maxDistanceMeters === "number" && parameters.maxDistanceMeters > 0 ? parameters.maxDistanceMeters : 12;
      if (!targetPosition) add(severity, "SPATIAL_TARGET_MISSING", "The required entrance or stage landmark is missing from the venue model.",
        { affectedGuestIds: ids, constraintId: String(constraint.id ?? "") });
      else {
        const far = ids.filter((id) => {
          const table = tables.get(byGuest.get(id)?.tableId ?? "");
          const point = table ? positionOf(table.position) : null;
          return !point || Math.hypot(point.x - targetPosition.x, point.y - targetPosition.y) > maxDistance;
        });
        if (far.length) add(severity, "SPATIAL_DISTANCE_EXCEEDED", `The assigned table is more than ${maxDistance} m from the required venue landmark.`,
          { affectedGuestIds: far, affectedTableIds: far.map((id) => byGuest.get(id)?.tableId).filter((id): id is string => !!id), constraintId: String(constraint.id ?? "") });
      }
    } else if (constraint.type === "avoid_activity_area") {
      const activityZones = venue.objects.filter((object) => ["dance_floor", "stage", "mandap"].includes(String(object.type)));
      const conflicts = ids.filter((id) => {
        const table = tables.get(byGuest.get(id)?.tableId ?? "");
        const tableRect = table ? rectOf(table) : null;
        return tableRect && activityZones.some((zone) => {
          const zoneRect = rectOf(zone);
          return zoneRect ? overlaps(tableRect, zoneRect) : false;
        });
      });
      if (conflicts.length) add(severity, "ACTIVITY_AREA_CONFLICT", "One or more assigned tables overlap an activity area in the venue model.",
        { affectedGuestIds: conflicts, affectedTableIds: [...new Set(conflicts.map((id) => byGuest.get(id)?.tableId).filter((id): id is string => !!id))], constraintId: String(constraint.id ?? "") });
    } else {
      add(severity, "CONSTRAINT_REQUIRES_MANUAL_REVIEW", `The ${String(constraint.type)} requirement cannot be certified from saved venue geometry and needs manual review.`,
        { affectedGuestIds: ids, constraintId: String(constraint.id ?? "") });
    }
  }
  const accessibility = guests.filter((guest) => guest.status === "active" && isRecord(guest.accessibility) &&
    (guest.accessibility.wheelchairAccess === true || guest.accessibility.mobilityAssistance === true) && byGuest.has(guest.id)).map((guest) => guest.id);
  if (accessibility.length) add("warning", "ACCESSIBILITY_MANUAL_REVIEW",
    "Accessibility needs require private operational confirmation of the assigned table and route; this validator does not certify route accessibility.",
    { affectedGuestIds: accessibility });
  const blockers = issues.filter((item) => item.severity === "error").length;
  return { valid: blockers === 0, blockers, warnings: issues.length - blockers, issues, validatedAt, venueGeometryVersion: venue.geometryVersion };
}
async function cleanupPublishedAssignments(deps: AwsSeatingDependencies, eventId: string, revisionId: string): Promise<boolean> {
  const items = await allByPrefix<Stored<Assignment>>(deps, eventId, `ASSIGNMENT#${revisionId}#`);
  for (let offset = 0; offset < items.length; offset += 95) {
    const chunk = items.slice(offset, offset + 95);
    if (!await deps.transactWrite(chunk.map((item) => ({ kind: "delete" as const, key: { PK: item.PK, SK: item.SK } })))) return false;
  }
  return true;
}

export function registerAwsSeatingRoutes(api: Hono<AppEnv>, deps: AwsSeatingDependencies): void {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? randomUUID;

  api.get("/events/:eventId/seating/draft", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return error(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(context, eventId, deps);
    if (isResponse(auth)) return auth;
    const state = await readState(deps, eventId);
    if (!state?.activeDraftRevisionKey || !state.activeDraftRevisionId) {
      return context.json({ draft: null, assignments: [], locks: { familyGroupIds: [], tableIds: [] }, lockedGuestIds: [] });
    }
    const found = await readRevision(deps, eventId, state.activeDraftRevisionKey);
    if (!found || found.revision.id !== state.activeDraftRevisionId || !["draft", "review", "publishing"].includes(found.revision.status)) {
      return error(context, 409, "SEATING_STATE_INCONSISTENT", "The active seating draft pointer is invalid. Contact the event owner.");
    }
    const [assignments, guests] = await Promise.all([
      readAssignments(deps, eventId, found.revision.id, true),
      loadGuests(deps, eventId),
    ]);
    return context.json(publicDraft(found.revision, assignments, guests));
  });

  api.post("/events/:eventId/seating/draft", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return error(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(context, eventId, deps);
    if (isResponse(auth)) return auth;
    if (auth.event.status === "archived") return error(context, 409, "EVENT_ARCHIVED", "Archived events cannot create seating drafts.");
    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !onlyKeys(body, ["optimizationRunId", "replaceDraftRevisionId", "expectedDraftVersion"]) ||
      (body.optimizationRunId !== undefined && !isUuid(body.optimizationRunId)) ||
      (body.replaceDraftRevisionId !== undefined && !isUuid(body.replaceDraftRevisionId)) ||
      (body.expectedDraftVersion !== undefined && (!Number.isInteger(body.expectedDraftVersion) || Number(body.expectedDraftVersion) < 1)) ||
      ((body.replaceDraftRevisionId === undefined) !== (body.expectedDraftVersion === undefined)) ||
      (body.replaceDraftRevisionId !== undefined && body.optimizationRunId === undefined)) {
      return error(context, 400, "VALIDATION_ERROR", "Provide an optional optimizationRunId; replacing a draft also requires its revision ID and expected version.");
    }

    const venue = await loadVenue(deps, eventId, auth.event.venueId);
    if (!venue) return error(context, 404, "VENUE_NOT_FOUND", "Save the event venue before creating a seating draft.");
    const state = await readState(deps, eventId);
    let replacedDraft: { revision: Revision; key: string } | null = null;
    if (state?.activeDraftRevisionId) {
      if (!state.activeDraftRevisionKey) return error(context, 409, "SEATING_STATE_INCONSISTENT", "The active draft pointer is incomplete.");
      const active = await readRevision(deps, eventId, state.activeDraftRevisionKey);
      if (!active || active.revision.id !== state.activeDraftRevisionId) {
        return error(context, 409, "SEATING_STATE_INCONSISTENT", "The active seating draft pointer is invalid.");
      }
      if (body.optimizationRunId && active.revision.sourceOptimizationRunId === body.optimizationRunId &&
        body.replaceDraftRevisionId === undefined) {
        const [assignments, guests] = await Promise.all([
          readAssignments(deps, eventId, active.revision.id, true), loadGuests(deps, eventId),
        ]);
        return context.json(publicDraft(active.revision, assignments, guests));
      }
      if (body.replaceDraftRevisionId !== active.revision.id || body.expectedDraftVersion !== active.revision.version ||
        !["draft", "review"].includes(active.revision.status)) {
        return error(context, 409, "ACTIVE_DRAFT_EXISTS", "An active draft exists. Supply its exact revision ID and version to replace it with this optimizer proposal.");
      }
      replacedDraft = active;
    } else if (body.replaceDraftRevisionId !== undefined) {
      return error(context, 409, "DRAFT_REPLACEMENT_NOT_FOUND", "There is no active draft to replace.");
    }

    let sourceAssignments: Assignment[] = [];
    let sourceOptimizationRunId: string | undefined;
    let basedOnRevisionId: string | undefined;
    let sourceLocks: Locks = { familyGroupIds: [], tableIds: [] };
    let publishedSource: Revision | null = null;
    if (replacedDraft) {
      sourceLocks = {
        familyGroupIds: [...replacedDraft.revision.locks.familyGroupIds],
        tableIds: [...replacedDraft.revision.locks.tableIds],
      };
      basedOnRevisionId = replacedDraft.revision.id;
    } else if (state?.currentPublishedRevisionKey && state.currentPublishedRevisionId) {
      const published = await readRevision(deps, eventId, state.currentPublishedRevisionKey);
      if (!published || published.revision.id !== state.currentPublishedRevisionId || published.revision.status !== "published") {
        return error(context, 409, "PUBLISHED_STATE_INCONSISTENT", "The current published revision pointer is invalid.");
      }
      publishedSource = published.revision;
      sourceLocks = {
        familyGroupIds: [...published.revision.locks.familyGroupIds],
        tableIds: [...published.revision.locks.tableIds],
      };
      basedOnRevisionId = published.revision.id;
    }
    if (body.optimizationRunId) {
      const proposal = await deps.getItem<JsonRecord>(`EVENT#${eventId}`, `PROPOSAL#${body.optimizationRunId}`);
      if (!proposal || proposal.eventId !== eventId || !isRecord(proposal.result) ||
        proposal.result.status !== "completed" || !Array.isArray(proposal.result.assignments)) {
        return error(context, 404, "OPTIMIZATION_PROPOSAL_NOT_FOUND", "A completed optimizer proposal for this event was not found.");
      }
      const baseStatus = proposal.basedOnSeatingStatus;
      if (baseStatus === "empty") {
        if (replacedDraft || state?.activeDraftRevisionId || state?.currentPublishedRevisionId) {
          return error(context, 409, "OPTIMIZER_PROPOSAL_STALE", "The event seating state changed after this optimizer run. Run optimization again against the current seating state.");
        }
      } else if (baseStatus === "draft" || baseStatus === "review") {
        if (!replacedDraft || replacedDraft.revision.id !== proposal.basedOnSeatingRevisionId ||
          replacedDraft.revision.version !== proposal.basedOnSeatingRevisionVersion) {
          return error(context, 409, "OPTIMIZER_PROPOSAL_STALE", "The draft changed after this optimizer run. Refresh the draft and run optimization again.");
        }
      } else if (baseStatus === "published") {
        if (replacedDraft || !publishedSource || publishedSource.id !== proposal.basedOnSeatingRevisionId ||
          publishedSource.version !== proposal.basedOnSeatingRevisionVersion) {
          return error(context, 409, "OPTIMIZER_PROPOSAL_STALE", "The published seating revision changed after this optimizer run. Run optimization again.");
        }
      } else {
        return error(context, 409, "OPTIMIZER_PROPOSAL_CONTEXT_MISSING", "This optimizer proposal does not record the seating revision it was based on. Run optimization again.");
      }
      sourceAssignments = proposal.result.assignments as Assignment[];
      sourceOptimizationRunId = body.optimizationRunId;
    } else if (publishedSource) {
      sourceAssignments = await readAssignments(deps, eventId, publishedSource.id, false);
    }

    if (sourceAssignments.length > MAX_ASSIGNMENTS) return error(context, 413, "SEATING_PLAN_TOO_LARGE", "This seating plan exceeds the supported assignment limit.");
    const guests = await loadGuests(deps, eventId);
    const issue = validatePlan(sourceAssignments, guests, venue);
    if (issue) return error(context, 409, "INVALID_OPTIMIZER_PROPOSAL", issue);

    const revisionId = newId();
    const revisionNumber = state?.nextRevisionNumber ?? 1;
    const timestamp = now().toISOString();
    const revision: Revision = {
      id: revisionId, eventId, revisionNumber, status: "draft", venueGeometryVersion: venue.geometryVersion,
      createdByCognitoSub: auth.principal.sub, createdAt: timestamp, assignmentCount: sourceAssignments.length,
      version: 1, locks: sourceLocks,
      ...(sourceOptimizationRunId ? { sourceOptimizationRunId } : {}),
      ...(basedOnRevisionId ? { basedOnRevisionId } : {}),
    };
    const key = revisionKey(revisionNumber, revisionId);
    const nextState: SeatingState = {
      eventId, activeDraftRevisionId: revisionId, activeDraftRevisionKey: key,
      currentPublishedRevisionId: state?.currentPublishedRevisionId ?? null,
      currentPublishedRevisionKey: state?.currentPublishedRevisionKey ?? null,
      nextRevisionNumber: revisionNumber + 1, version: (state?.version ?? 0) + 1, updatedAt: timestamp,
    };

    // Assignment rows are staged before the pointer is activated. If the final
    // compare-and-swap fails, staged rows are deleted so no incomplete draft is visible.
    try {
      for (let offset = 0; offset < sourceAssignments.length; offset += 95) {
        const chunk = sourceAssignments.slice(offset, offset + 95);
        const ok = await deps.transactWrite(chunk.map((assignment) => ({
          kind: "put" as const, item: assignmentItem(eventId, revisionId, assignment),
          condition: { kind: "absent" as const },
        })));
        if (!ok) throw new Error("DRAFT_ASSIGNMENT_STAGE_CONFLICT");
      }
      const finalWrites: AwsSeatingWrite[] = [
        { kind: "put", item: revisionItem(eventId, revision), condition: { kind: "absent" } },
        { kind: "put", item: stateItem(eventId, nextState), condition: state ? { kind: "version", expected: state.version } : { kind: "absent" } },
      ];
      if (replacedDraft) {
        finalWrites.push({
          kind: "put",
          item: revisionItem(eventId, { ...replacedDraft.revision, status: "abandoned", version: replacedDraft.revision.version + 1 }),
          condition: { kind: "version", expected: replacedDraft.revision.version },
        });
      }
      const created = await deps.transactWrite(finalWrites);
      if (!created) throw new Error("SEATING_DRAFT_CREATE_CONFLICT");
    } catch (caught) {
      for (let offset = 0; offset < sourceAssignments.length; offset += 95) {
        const chunk = sourceAssignments.slice(offset, offset + 95);
        await deps.transactWrite(chunk.map((assignment) => ({
          kind: "delete" as const, key: { PK: `EVENT#${eventId}`, SK: draftAssignmentKey(revisionId, assignment.guestId) },
        }))).catch(() => false);
      }
      if (caught instanceof Error && caught.message === "DRAFT_ASSIGNMENT_STAGE_CONFLICT") {
        return error(context, 409, "DRAFT_ASSIGNMENT_CONFLICT", "The draft assignment rows could not be staged. Refresh and retry.");
      }
      if (caught instanceof Error && caught.message === "SEATING_DRAFT_CREATE_CONFLICT") {
        return error(context, 409, "SEATING_DRAFT_CONFLICT", "The seating state changed while the draft was being created. Refresh and retry.");
      }
      throw caught;
    }
    if (replacedDraft) {
      const oldRows = await allByPrefix<Stored<Assignment>>(deps, eventId, `ASSIGNMENT#DRAFT#${replacedDraft.revision.id}#`);
      for (let offset = 0; offset < oldRows.length; offset += 95) {
        const chunk = oldRows.slice(offset, offset + 95);
        await deps.transactWrite(chunk.map((item) => ({ kind: "delete" as const, key: { PK: item.PK, SK: item.SK } }))).catch(() => false);
      }
    }
    return context.json({ draft: revision, assignments: sourceAssignments, locks: revision.locks, lockedGuestIds: [] }, 201);
  });

  api.patch("/events/:eventId/seating/assignments", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return error(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(context, eventId, deps);
    if (isResponse(auth)) return auth;
    if (auth.event.status === "archived") return error(context, 409, "EVENT_ARCHIVED", "Archived events cannot change the seating plan.");
    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !onlyKeys(body, ["revisionId", "expectedVersion", "operations"]) ||
      !isUuid(body.revisionId) || !Number.isInteger(body.expectedVersion) ||
      Number(body.expectedVersion) < 1 || !Array.isArray(body.operations) ||
      body.operations.length < 1 || body.operations.length > MAX_OPERATIONS) {
      return error(context, 400, "VALIDATION_ERROR", "Provide revisionId, expectedVersion and 1–50 assignment operations.");
    }
    const state = await readState(deps, eventId);
    if (state?.activeDraftRevisionId !== body.revisionId || !state.activeDraftRevisionKey) {
      return error(context, 409, "NOT_ACTIVE_DRAFT", "Manual edits can only be applied to the active draft.");
    }
    const found = await readRevision(deps, eventId, state.activeDraftRevisionKey);
    if (!found || found.revision.status !== "draft") return error(context, 409, "DRAFT_NOT_EDITABLE", "Only a draft can be edited. Reopen a reviewed plan first.");
    const revision = found.revision;
    if (revision.version !== body.expectedVersion) return error(context, 409, "DRAFT_VERSION_CONFLICT", "The draft changed since it was loaded. Refresh before editing.");
    const venue = await loadVenue(deps, eventId, auth.event.venueId);
    if (!venue) return error(context, 404, "VENUE_NOT_FOUND", "The event venue was not found.");
    const [previous, guests] = await Promise.all([
      readAssignments(deps, eventId, revision.id, true), loadGuests(deps, eventId),
    ]);
    const guestsById = new Map(guests.map((guest) => [guest.id, guest]));
    const tablesById = new Map(venue.tables.map((table) => [table.id, table]));
    const current = new Map(previous.map((assignment) => [assignment.guestId, { ...assignment }]));
    const original = new Map(previous.map((assignment) => [assignment.guestId, assignment]));
    const overrideAllowed = (assignment: Assignment, guest: Guest): boolean => isLocked(assignment, guest, revision, venue);

    for (const operation of body.operations) {
      if (!isRecord(operation) || typeof operation.type !== "string") return error(context, 400, "VALIDATION_ERROR", "An assignment operation is malformed.");
      const override = operation.overrideLocks === true;
      if (operation.type === "move_guest") {
        if (!onlyKeys(operation, ["type", "guestId", "targetTableId", "chairId", "overrideLocks"]) ||
          !isUuid(operation.guestId) || !isUuid(operation.targetTableId) ||
          (operation.chairId !== undefined && !isUuid(operation.chairId)) ||
          (operation.overrideLocks !== undefined && typeof operation.overrideLocks !== "boolean")) {
          return error(context, 400, "VALIDATION_ERROR", "A move_guest operation contains invalid fields.");
        }
        const guest = guestsById.get(operation.guestId);
        const assignment = current.get(operation.guestId);
        const target = tablesById.get(operation.targetTableId);
        if (!guest || guest.status !== "active") return error(context, 404, "GUEST_NOT_FOUND", "The active guest was not found.");
        if (!target) return error(context, 404, "TABLE_NOT_FOUND", "The target table does not exist in this venue.");
        if (assignment && overrideAllowed(assignment, guest) && !override) return error(context, 409, "ASSIGNMENT_LOCKED", "The guest or its source table is locked. Set overrideLocks to true to approve this move.");
        if (target.locked || revision.locks.tableIds.includes(target.id)) return error(context, 409, "TARGET_TABLE_LOCKED", "The target table is locked.");
        const next = [...current.values()].filter((item) => item.guestId !== guest.id);
        const chairId = operation.chairId as string | undefined ?? getChairForTable(target, next, new Set());
        if (target.chairs.length > 0 && !chairId) return error(context, 409, "NO_FREE_CHAIR", "The target table has no free chair.");
        if (chairId && !target.chairs.some((chair) => chair.id === chairId && chair.locked !== true)) return error(context, 400, "INVALID_CHAIR", "The selected chair is unavailable at the target table.");
        const moved: Assignment = { guestId: guest.id, tableId: target.id, locked: assignment?.locked ?? false, source: "manual", ...(chairId ? { chairId } : {}) };
        current.set(guest.id, moved);
      } else if (operation.type === "swap_guests") {
        if (!onlyKeys(operation, ["type", "guestIdA", "guestIdB", "overrideLocks"]) ||
          !isUuid(operation.guestIdA) || !isUuid(operation.guestIdB) || operation.guestIdA === operation.guestIdB ||
          (operation.overrideLocks !== undefined && typeof operation.overrideLocks !== "boolean")) {
          return error(context, 400, "VALIDATION_ERROR", "A swap_guests operation contains invalid fields.");
        }
        const a = current.get(operation.guestIdA); const b = current.get(operation.guestIdB);
        const guestA = guestsById.get(operation.guestIdA); const guestB = guestsById.get(operation.guestIdB);
        if (!a || !b || !guestA || !guestB) return error(context, 404, "ASSIGNMENT_NOT_FOUND", "Both guests must have active assignments before swapping.");
        if (!override && (overrideAllowed(a, guestA) || overrideAllowed(b, guestB))) return error(context, 409, "ASSIGNMENT_LOCKED", "A guest, family or table is locked. Set overrideLocks to true to approve this swap.");
        const tableA = tablesById.get(a.tableId); const tableB = tablesById.get(b.tableId);
        if (!tableA || !tableB || tableA.locked || tableB.locked || revision.locks.tableIds.includes(tableA.id) || revision.locks.tableIds.includes(tableB.id)) {
          if (!override) return error(context, 409, "ASSIGNMENT_LOCKED", "A source table is locked. Set overrideLocks to true to approve this swap.");
        }
        const nextA: Assignment = { ...a, tableId: b.tableId, source: "manual" };
        const nextB: Assignment = { ...b, tableId: a.tableId, source: "manual" };
        if (a.chairId && b.chairId && a.tableId === b.tableId) {
          nextA.chairId = b.chairId; nextB.chairId = a.chairId;
        } else if (a.chairId || b.chairId) {
          const chairA = tableB ? getChairForTable(tableB, [...current.values()], new Set([a.guestId, b.guestId])) : undefined;
          const chairB = tableA ? getChairForTable(tableA, [...current.values()], new Set([a.guestId, b.guestId])) : undefined;
          if ((tableB?.chairs.length && !chairA) || (tableA?.chairs.length && !chairB)) return error(context, 409, "NO_FREE_CHAIR", "The swap cannot reserve a chair at both destination tables.");
          if (chairA) nextA.chairId = chairA; else delete nextA.chairId;
          if (chairB) nextB.chairId = chairB; else delete nextB.chairId;
        }
        current.set(a.guestId, nextA); current.set(b.guestId, nextB);
      } else if (operation.type === "move_family_group") {
        if (!onlyKeys(operation, ["type", "familyGroupId", "targetTableId", "overrideLocks"]) ||
          typeof operation.familyGroupId !== "string" || operation.familyGroupId.length < 1 || operation.familyGroupId.length > 100 ||
          !isUuid(operation.targetTableId) || (operation.overrideLocks !== undefined && typeof operation.overrideLocks !== "boolean")) {
          return error(context, 400, "VALIDATION_ERROR", "A move_family_group operation contains invalid fields.");
        }
        const target = tablesById.get(operation.targetTableId);
        if (!target) return error(context, 404, "TABLE_NOT_FOUND", "The target table does not exist in this venue.");
        if (target.locked || revision.locks.tableIds.includes(target.id)) return error(context, 409, "TARGET_TABLE_LOCKED", "The target table is locked.");
        const members = guests.filter((guest) => guest.status === "active" && guest.familyGroupId === operation.familyGroupId && current.has(guest.id));
        if (members.length === 0) return error(context, 404, "FAMILY_GROUP_NOT_FOUND", "No assigned active guests were found in this family group.");
        const memberIds = new Set(members.map((guest) => guest.id));
        if (!override && revision.locks.familyGroupIds.includes(operation.familyGroupId)) return error(context, 409, "ASSIGNMENT_LOCKED", "The family group is locked.");
        if (!override && members.some((guest) => {
          const assignment = current.get(guest.id)!;
          return overrideAllowed(assignment, guest);
        })) return error(context, 409, "ASSIGNMENT_LOCKED", "A family member or source table is locked.");
        const others = [...current.values()].filter((assignment) => !memberIds.has(assignment.guestId));
        if (others.filter((assignment) => assignment.tableId === target.id).length + members.length > target.capacity) {
          return error(context, 409, "TABLE_CAPACITY_EXCEEDED", "The entire family group does not fit at the target table.");
        }
        const reserved = new Set<string>();
        const assigned: Assignment[] = [];
        for (const guest of members) {
          const previousAssignment = current.get(guest.id)!;
          let chairId: string | undefined;
          if (target.chairs.length > 0) {
            chairId = target.chairs.find((chair) => typeof chair.id === "string" && chair.locked !== true && !reserved.has(chair.id) &&
              !others.some((assignment) => assignment.tableId === target.id && assignment.chairId === chair.id))?.id as string | undefined;
            if (!chairId) return error(context, 409, "NO_FREE_CHAIR", "The entire family group does not fit in the available chairs.");
            reserved.add(chairId);
          }
          assigned.push({ guestId: guest.id, tableId: target.id, locked: previousAssignment.locked, source: "manual", ...(chairId ? { chairId } : {}) });
        }
        for (const assignment of assigned) current.set(assignment.guestId, assignment);
      } else if (operation.type === "unassign_guest") {
        if (!onlyKeys(operation, ["type", "guestId", "overrideLocks"]) || !isUuid(operation.guestId) ||
          (operation.overrideLocks !== undefined && typeof operation.overrideLocks !== "boolean")) return error(context, 400, "VALIDATION_ERROR", "An unassign_guest operation contains invalid fields.");
        const assignment = current.get(operation.guestId); const guest = guestsById.get(operation.guestId);
        if (!assignment || !guest) return error(context, 404, "ASSIGNMENT_NOT_FOUND", "The guest assignment was not found.");
        if (!override && overrideAllowed(assignment, guest)) return error(context, 409, "ASSIGNMENT_LOCKED", "The assignment is locked. Set overrideLocks to true to approve unassigning it.");
        current.delete(operation.guestId);
      } else if (operation.type === "set_guest_lock") {
        if (!onlyKeys(operation, ["type", "guestId", "locked"]) || !isUuid(operation.guestId) || typeof operation.locked !== "boolean") return error(context, 400, "VALIDATION_ERROR", "A set_guest_lock operation contains invalid fields.");
        const assignment = current.get(operation.guestId);
        if (!assignment) return error(context, 404, "ASSIGNMENT_NOT_FOUND", "The guest assignment was not found.");
        current.set(operation.guestId, { ...assignment, locked: operation.locked });
      } else if (operation.type === "set_family_group_lock") {
        if (!onlyKeys(operation, ["type", "familyGroupId", "locked"]) ||
          typeof operation.familyGroupId !== "string" || operation.familyGroupId.length < 1 || operation.familyGroupId.length > 100 ||
          typeof operation.locked !== "boolean" || !guests.some((guest) => guest.familyGroupId === operation.familyGroupId)) {
          return error(context, 400, "VALIDATION_ERROR", "A set_family_group_lock operation contains invalid fields.");
        }
        const ids = new Set(revision.locks.familyGroupIds);
        if (operation.locked) ids.add(operation.familyGroupId); else ids.delete(operation.familyGroupId);
        revision.locks.familyGroupIds = [...ids];
      } else if (operation.type === "set_table_lock") {
        if (!onlyKeys(operation, ["type", "tableId", "locked"]) || !isUuid(operation.tableId) ||
          typeof operation.locked !== "boolean" || !tablesById.has(operation.tableId)) return error(context, 400, "VALIDATION_ERROR", "A set_table_lock operation contains invalid fields.");
        const ids = new Set(revision.locks.tableIds);
        if (operation.locked) ids.add(operation.tableId); else ids.delete(operation.tableId);
        revision.locks.tableIds = [...ids];
      } else {
        return error(context, 400, "UNSUPPORTED_OPERATION", "The assignment operation type is not supported.");
      }
    }

    const nextAssignments = [...current.values()];
    const issue = validatePlan(nextAssignments, guests, venue);
    if (issue) return error(context, 409, "INVALID_SEATING_EDIT", issue);
    const writes = actionsForDraftUpdate(eventId, previous, nextAssignments, revision, revision.version);
    if (writes.length > MAX_TXN_ACTIONS) return error(context, 413, "EDIT_BATCH_TOO_LARGE", "This edit affects too many assignments for one atomic update. Split it into smaller edits.");
    const updatedRevision = (writes[0] as Extract<AwsSeatingWrite, { kind: "put" }>).item.data as Revision;
    updatedRevision.locks = revision.locks;
    const saved = await deps.transactWrite(writes);
    if (!saved) return error(context, 409, "DRAFT_VERSION_CONFLICT", "The draft changed while the edit was being saved. Refresh and retry.");
    return context.json({ draft: updatedRevision, assignments: nextAssignments, changedGuestIds: [...new Set([...previous, ...nextAssignments].map((item) => item.guestId).filter((id) => JSON.stringify(original.get(id)) !== JSON.stringify(current.get(id))))] });
  });

  api.post("/events/:eventId/seating/validate", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return error(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(context, eventId, deps);
    if (isResponse(auth)) return auth;
    if (auth.event.status === "archived") return error(context, 409, "EVENT_ARCHIVED", "Archived events cannot change the seating plan.");
    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !onlyKeys(body, ["expectedVersion"]) ||
      !Number.isInteger(body.expectedVersion) || Number(body.expectedVersion) < 1) {
      return error(context, 400, "VALIDATION_ERROR", "Provide the draft expectedVersion.");
    }
    const state = await readState(deps, eventId);
    if (!state?.activeDraftRevisionId || !state.activeDraftRevisionKey) return error(context, 404, "DRAFT_NOT_FOUND", "There is no active seating draft to validate.");
    const found = await readRevision(deps, eventId, state.activeDraftRevisionKey);
    if (!found || !["draft", "review"].includes(found.revision.status)) return error(context, 409, "DRAFT_NOT_EDITABLE", "The active revision cannot be reviewed.");
    if (found.revision.version !== body.expectedVersion) return error(context, 409, "DRAFT_VERSION_CONFLICT", "The draft changed since it was loaded. Refresh before reviewing.");
    const venue = await loadVenue(deps, eventId, auth.event.venueId);
    if (!venue) return error(context, 404, "VENUE_NOT_FOUND", "The event venue was not found.");
    const [assignments, guests, constraints] = await Promise.all([
      readAssignments(deps, eventId, found.revision.id, true), loadGuests(deps, eventId), loadConstraints(deps, eventId),
    ]);
    const report = makeValidationReport(found.revision, assignments, guests, venue, constraints, now().toISOString());
    const reviewed: Revision = {
      ...found.revision, status: report.valid ? "review" : "draft", validationReport: report,
      version: found.revision.version + 1,
    };
    const saved = await deps.transactWrite([{
      kind: "put", item: revisionItem(eventId, reviewed),
      condition: { kind: "version", expected: found.revision.version },
    }]);
    if (!saved) return error(context, 409, "DRAFT_VERSION_CONFLICT", "The draft changed during validation. Refresh and review again.");
    return context.json({ revision: reviewed, report });
  });

  api.post("/events/:eventId/seating/reopen", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return error(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(context, eventId, deps);
    if (isResponse(auth)) return auth;
    if (auth.event.status === "archived") return error(context, 409, "EVENT_ARCHIVED", "Archived events cannot change the seating plan.");
    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !onlyKeys(body, ["expectedVersion"]) ||
      !Number.isInteger(body.expectedVersion) || Number(body.expectedVersion) < 1) {
      return error(context, 400, "VALIDATION_ERROR", "Provide the active draft expectedVersion.");
    }
    const state = await readState(deps, eventId);
    if (!state?.activeDraftRevisionId || !state.activeDraftRevisionKey) return error(context, 404, "DRAFT_NOT_FOUND", "There is no active seating draft to reopen.");
    const found = await readRevision(deps, eventId, state.activeDraftRevisionKey);
    if (!found || !["review", "publishing"].includes(found.revision.status) || found.revision.version !== body.expectedVersion) {
      return error(context, 409, "DRAFT_VERSION_CONFLICT", "Only the active reviewed or interrupted publishing draft with the expected version can be reopened.");
    }
    if (found.revision.status === "publishing") {
      const cleaned = await cleanupPublishedAssignments(deps, eventId, found.revision.id);
      if (!cleaned) return error(context, 503, "PUBLISH_RECOVERY_FAILED", "Partial revision snapshot cleanup failed. Retry reopening before editing.");
    }
    const reopened: Revision = { ...found.revision, status: "draft", version: found.revision.version + 1 };
    delete reopened.validationReport;
    delete reopened.publishedAt;
    delete reopened.warningsAcknowledgedAt;
    delete reopened.warningsAcknowledgedByCognitoSub;
    const saved = await deps.transactWrite([{
      kind: "put", item: revisionItem(eventId, reopened),
      condition: { kind: "version", expected: found.revision.version },
    }]);
    if (!saved) return error(context, 409, "DRAFT_VERSION_CONFLICT", "The draft changed while it was being reopened. Refresh and retry.");
    return context.json({ draft: reopened });
  });

  api.post("/events/:eventId/seating/publish", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return error(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(context, eventId, deps, true);
    if (isResponse(auth)) return auth;
    if (auth.event.status === "archived") return error(context, 409, "EVENT_ARCHIVED", "Archived events cannot change the seating plan.");
    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !onlyKeys(body, ["revisionId", "expectedVersion", "acknowledgeWarnings"]) ||
      !isUuid(body.revisionId) || !Number.isInteger(body.expectedVersion) || Number(body.expectedVersion) < 1 ||
      (body.acknowledgeWarnings !== undefined && typeof body.acknowledgeWarnings !== "boolean")) {
      return error(context, 400, "VALIDATION_ERROR", "Provide revisionId, expectedVersion and optional acknowledgeWarnings.");
    }
    const state = await readState(deps, eventId);
    if (state?.currentPublishedRevisionId === body.revisionId && state.currentPublishedRevisionKey) {
      const already = await readRevision(deps, eventId, state.currentPublishedRevisionKey);
      if (already?.revision.status === "published") return context.json({ revision: already.revision, idempotent: true });
    }
    if (!state?.activeDraftRevisionId || state.activeDraftRevisionId !== body.revisionId || !state.activeDraftRevisionKey) {
      return error(context, 409, "NOT_ACTIVE_DRAFT", "Only the active seating draft can be published.");
    }
    const found = await readRevision(deps, eventId, state.activeDraftRevisionKey);
    if (!found || found.revision.status !== "review" || found.revision.version !== body.expectedVersion) {
      return error(context, 409, "DRAFT_NOT_READY", "The draft must pass review and match the expected version before publication.");
    }
    const report = found.revision.validationReport;
    if (!report || !report.valid || report.blockers > 0) return error(context, 409, "REVIEW_BLOCKERS", "Resolve every review blocker before publication.");
    if (report.warnings > 0 && body.acknowledgeWarnings !== true) {
      return error(context, 409, "REVIEW_WARNINGS_UNACKNOWLEDGED", "The event owner must explicitly acknowledge review warnings before publication.");
    }
    const venue = await loadVenue(deps, eventId, auth.event.venueId);
    if (!venue) return error(context, 404, "VENUE_NOT_FOUND", "The event venue was not found.");
    if (venue.geometryVersion !== found.revision.venueGeometryVersion || venue.geometryVersion !== report.venueGeometryVersion) {
      return error(context, 409, "VENUE_GEOMETRY_STALE", "The venue changed after review. Validate the draft again before publishing.");
    }
    const publishing: Revision = { ...found.revision, status: "publishing", version: found.revision.version + 1 };
    const frozen = await deps.transactWrite([{
      kind: "put", item: revisionItem(eventId, publishing),
      condition: { kind: "version", expected: found.revision.version },
    }]);
    if (!frozen) return error(context, 409, "PUBLISH_CONFLICT", "The draft changed while publication was starting. Refresh and retry.");

    const assignments = await readAssignments(deps, eventId, publishing.id, true);
    try {
      for (let offset = 0; offset < assignments.length; offset += 95) {
        const chunk = assignments.slice(offset, offset + 95);
        const staged = await deps.transactWrite(chunk.map((assignment) => ({
          kind: "put" as const, item: assignmentItem(eventId, publishing.id, assignment, false),
          condition: { kind: "absent" as const },
        })));
        if (!staged) throw new Error("REVISION_SNAPSHOT_STAGE_CONFLICT");
      }
    } catch {
      await cleanupPublishedAssignments(deps, eventId, publishing.id);
      return error(context, 503, "REVISION_SNAPSHOT_FAILED", "The immutable seating snapshot could not be staged. Reopen the draft, validate it again and retry publication.");
    }

    const publishedAt = now().toISOString();
    const published: Revision = {
      ...publishing, status: "published", publishedAt, version: publishing.version + 1,
      ...(report.warnings > 0 ? { warningsAcknowledgedAt: publishedAt, warningsAcknowledgedByCognitoSub: auth.principal.sub } : {}),
    };
    const nextState: SeatingState = {
      ...state, activeDraftRevisionId: null, activeDraftRevisionKey: null,
      currentPublishedRevisionId: published.id, currentPublishedRevisionKey: found.key,
      version: state.version + 1, updatedAt: publishedAt,
    };
    const writes: AwsSeatingWrite[] = [
      { kind: "put", item: revisionItem(eventId, published), condition: { kind: "version", expected: publishing.version } },
      { kind: "put", item: stateItem(eventId, nextState), condition: { kind: "version", expected: state.version } },
      { kind: "check", key: { PK: `EVENT#${eventId}`, SK: `VENUE#${auth.event.venueId}` },
        condition: { kind: "geometryVersion", expected: publishing.venueGeometryVersion } },
    ];
    if (state.currentPublishedRevisionKey && state.currentPublishedRevisionId) {
      const previous = await readRevision(deps, eventId, state.currentPublishedRevisionKey);
      if (previous?.revision.status === "published") {
        writes.push({
          kind: "put", item: revisionItem(eventId, { ...previous.revision, status: "superseded", version: previous.revision.version + 1 }),
          condition: { kind: "version", expected: previous.revision.version },
        });
      }
    }
    const committed = await deps.transactWrite(writes);
    if (!committed) {
      await cleanupPublishedAssignments(deps, eventId, publishing.id);
      return error(context, 409, "PUBLISH_CONFLICT", "The seating state, previous revision or venue changed during publication. The previous published plan remains active; reopen and revalidate this draft.");
    }
    return context.json({ revision: published, assignmentCount: assignments.length, publishedAt });
  });

  api.get("/events/:eventId/revisions", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return error(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(context, eventId, deps, true);
    if (isResponse(auth)) return auth;
    const items = await allByPrefix<Stored<Revision>>(deps, eventId, "REVISION#");
    const revisions = items.map((item) => domain(item)).filter((item): item is Revision => item !== null)
      .sort((a, b) => b.revisionNumber - a.revisionNumber);
    const state = await readState(deps, eventId);
    return context.json({ revisions, currentPublishedRevisionId: state?.currentPublishedRevisionId ?? null, activeDraftRevisionId: state?.activeDraftRevisionId ?? null });
  });

  api.get("/events/:eventId/revisions/:revisionId", async (context) => {
    const eventId = context.req.param("eventId");
    const revisionId = context.req.param("revisionId");
    if (!isUuid(eventId) || !isUuid(revisionId)) return error(context, 400, "VALIDATION_ERROR", "The event and revision IDs must be UUIDs.");
    const auth = await authorize(context, eventId, deps, true);
    if (isResponse(auth)) return auth;
    const items = await allByPrefix<Stored<Revision>>(deps, eventId, "REVISION#");
    const stored = items.find((candidate) => domain(candidate)?.id === revisionId);
    const revision = stored ? domain(stored) : null;
    if (!revision || !["published", "superseded"].includes(revision.status)) return error(context, 404, "REVISION_NOT_FOUND", "The requested published revision was not found.");
    const assignments = await readAssignments(deps, eventId, revisionId, false);
    return context.json({ revision, assignments });
  });

  api.post("/events/:eventId/revisions/:revisionId/rollback", async (context) => {
    const eventId = context.req.param("eventId");
    const revisionId = context.req.param("revisionId");
    if (!isUuid(eventId) || !isUuid(revisionId)) return error(context, 400, "VALIDATION_ERROR", "The event and revision IDs must be UUIDs.");
    const auth = await authorize(context, eventId, deps, true);
    if (isResponse(auth)) return auth;
    if (auth.event.status === "archived") return error(context, 409, "EVENT_ARCHIVED", "Archived events cannot change the seating plan.");
    const body: unknown = await context.req.json().catch(() => ({}));
    if (!isRecord(body) || !onlyKeys(body, ["replaceDraftRevisionId", "expectedDraftVersion"]) ||
      (body.replaceDraftRevisionId !== undefined && !isUuid(body.replaceDraftRevisionId)) ||
      (body.expectedDraftVersion !== undefined && (!Number.isInteger(body.expectedDraftVersion) || Number(body.expectedDraftVersion) < 1)) ||
      ((body.replaceDraftRevisionId === undefined) !== (body.expectedDraftVersion === undefined))) {
      return error(context, 400, "VALIDATION_ERROR", "To replace an active draft, provide both replaceDraftRevisionId and expectedDraftVersion.");
    }
    const items = await allByPrefix<Stored<Revision>>(deps, eventId, "REVISION#");
    const sourceItem = items.find((item) => domain(item)?.id === revisionId);
    const source = sourceItem ? domain(sourceItem) : null;
    if (!source || !["published", "superseded"].includes(source.status) || !source.publishedAt) {
      return error(context, 404, "REVISION_NOT_FOUND", "Only a prior published revision can be used as a rollback source.");
    }
    const state = await readState(deps, eventId);
    let replaced: { revision: Revision; key: string } | null = null;
    if (state?.activeDraftRevisionId) {
      if (body.replaceDraftRevisionId !== state.activeDraftRevisionId || !state.activeDraftRevisionKey ||
        body.expectedDraftVersion === undefined) {
        return error(context, 409, "ACTIVE_DRAFT_EXISTS", "An active draft exists. Supply its ID and version to replace it explicitly.");
      }
      replaced = await readRevision(deps, eventId, state.activeDraftRevisionKey);
      if (!replaced || replaced.revision.status !== "draft" && replaced.revision.status !== "review" ||
        replaced.revision.version !== body.expectedDraftVersion) {
        return error(context, 409, "DRAFT_VERSION_CONFLICT", "The active draft changed or cannot be replaced. Refresh and retry.");
      }
    } else if (body.replaceDraftRevisionId !== undefined) {
      return error(context, 409, "DRAFT_REPLACEMENT_NOT_FOUND", "There is no active draft to replace.");
    }

    const venue = await loadVenue(deps, eventId, auth.event.venueId);
    if (!venue) return error(context, 404, "VENUE_NOT_FOUND", "The event venue was not found.");
    const assignments = await readAssignments(deps, eventId, source.id, false);
    if (assignments.length > MAX_ASSIGNMENTS || assignments.some((item) => !isAssignment(item))) {
      return error(context, 409, "REVISION_SNAPSHOT_INVALID", "The source revision contains invalid or oversized assignment data.");
    }
    const guests = await loadGuests(deps, eventId);
    const validFamilies = new Set(guests.map((guest) => guest.familyGroupId));
    const validTables = new Set(venue.tables.map((table) => table.id));
    const locks: Locks = {
      familyGroupIds: source.locks.familyGroupIds.filter((id) => validFamilies.has(id)),
      tableIds: source.locks.tableIds.filter((id) => validTables.has(id)),
    };
    const revisionIdNew = newId();
    const revisionNumber = state?.nextRevisionNumber ?? 1;
    const timestamp = now().toISOString();
    const rollback: Revision = {
      id: revisionIdNew,
      eventId,
      revisionNumber,
      status: "draft",
      venueGeometryVersion: venue.geometryVersion,
      createdByCognitoSub: auth.principal.sub,
      createdAt: timestamp,
      assignmentCount: assignments.length,
      version: 1,
      locks,
      basedOnRevisionId: source.id,
    };
    const rollbackKey = revisionKey(revisionNumber, revisionIdNew);
    const nextState: SeatingState = {
      eventId,
      activeDraftRevisionId: revisionIdNew,
      activeDraftRevisionKey: rollbackKey,
      currentPublishedRevisionId: state?.currentPublishedRevisionId ?? null,
      currentPublishedRevisionKey: state?.currentPublishedRevisionKey ?? null,
      nextRevisionNumber: revisionNumber + 1,
      version: (state?.version ?? 0) + 1,
      updatedAt: timestamp,
    };
    try {
      for (let offset = 0; offset < assignments.length; offset += 95) {
        const chunk = assignments.slice(offset, offset + 95);
        const staged = await deps.transactWrite(chunk.map((assignment) => ({
          kind: "put" as const,
          item: assignmentItem(eventId, revisionIdNew, assignment, true),
          condition: { kind: "absent" as const },
        })));
        if (!staged) throw new Error("ROLLBACK_ASSIGNMENT_STAGE_CONFLICT");
      }
      const writes: AwsSeatingWrite[] = [
        { kind: "put", item: revisionItem(eventId, rollback), condition: { kind: "absent" } },
        { kind: "put", item: stateItem(eventId, nextState), condition: state ? { kind: "version", expected: state.version } : { kind: "absent" } },
      ];
      if (replaced) {
        writes.push({
          kind: "put",
          item: revisionItem(eventId, { ...replaced.revision, status: "abandoned", version: replaced.revision.version + 1 }),
          condition: { kind: "version", expected: replaced.revision.version },
        });
      }
      if (!await deps.transactWrite(writes)) throw new Error("ROLLBACK_STATE_CONFLICT");
    } catch (caught) {
      for (let offset = 0; offset < assignments.length; offset += 95) {
        const chunk = assignments.slice(offset, offset + 95);
        await deps.transactWrite(chunk.map((assignment) => ({
          kind: "delete" as const,
          key: { PK: `EVENT#${eventId}`, SK: draftAssignmentKey(revisionIdNew, assignment.guestId) },
        }))).catch(() => false);
      }
      if (caught instanceof Error && caught.message === "ROLLBACK_ASSIGNMENT_STAGE_CONFLICT") {
        return error(context, 409, "ROLLBACK_ASSIGNMENT_CONFLICT", "The rollback assignment rows could not be staged. Refresh and retry.");
      }
      if (caught instanceof Error && caught.message === "ROLLBACK_STATE_CONFLICT") {
        return error(context, 409, "ROLLBACK_CONFLICT", "The seating state changed while rollback was being created. Refresh and retry.");
      }
      throw caught;
    }
    if (replaced) {
      const oldRows = await allByPrefix<Stored<Assignment>>(deps, eventId, `ASSIGNMENT#DRAFT#${replaced.revision.id}#`);
      for (let offset = 0; offset < oldRows.length; offset += 95) {
        const chunk = oldRows.slice(offset, offset + 95);
        await deps.transactWrite(chunk.map((item) => ({ kind: "delete" as const, key: { PK: item.PK, SK: item.SK } }))).catch(() => false);
      }
    }
    return context.json({ draft: rollback, assignments, basedOnRevisionId: source.id }, 201);
  });

}
