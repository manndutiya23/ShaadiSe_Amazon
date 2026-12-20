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
type Venue = JsonRecord & { id: string; eventId: string; geometryVersion: number; tables: VenueTable[] };
type Assignment = { guestId: string; tableId: string; chairId?: string; locked: boolean; source: "optimizer" | "manual" | "imported" };
type Locks = { familyGroupIds: string[]; tableIds: string[] };
type Revision = {
  id: string; eventId: string; revisionNumber: number; status: "draft" | "review" | "published" | "superseded";
  venueGeometryVersion: number; createdByCognitoSub: string; createdAt: string; assignmentCount: number;
  version: number; locks: Locks; sourceOptimizationRunId?: string; basedOnRevisionId?: string;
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
  if (membership?.role === "coordinator") return { principal: user, event: authorizedEvent, role: "coordinator" };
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
      if (!table.chairs.some((chair) => chair.id === assignment.chairId)) return "An assigned chair does not belong to its table.";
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
    if (!found || found.revision.id !== state.activeDraftRevisionId || !["draft", "review"].includes(found.revision.status)) {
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
    if (!isRecord(body) || !onlyKeys(body, ["optimizationRunId"]) ||
      (body.optimizationRunId !== undefined && !isUuid(body.optimizationRunId))) {
      return error(context, 400, "VALIDATION_ERROR", "Provide an optional valid optimizationRunId.");
    }

    const venue = await loadVenue(deps, eventId, auth.event.venueId);
    if (!venue) return error(context, 404, "VENUE_NOT_FOUND", "Save the event venue before creating a seating draft.");
    const state = await readState(deps, eventId);
    if (state?.activeDraftRevisionId) {
      const active = await readRevision(deps, eventId, state.activeDraftRevisionKey);
      if (body.optimizationRunId && active?.revision.sourceOptimizationRunId === body.optimizationRunId) {
        const [assignments, guests] = await Promise.all([
          readAssignments(deps, eventId, active.revision.id, true), loadGuests(deps, eventId),
        ]);
        return context.json(publicDraft(active.revision, assignments, guests));
      }
      return error(context, 409, "ACTIVE_DRAFT_EXISTS", "An editable seating draft already exists. Finish, reopen or explicitly replace it before creating another.");
    }

    let sourceAssignments: Assignment[] = [];
    let sourceOptimizationRunId: string | undefined;
    let basedOnRevisionId: string | undefined;
    if (body.optimizationRunId) {
      const proposal = await deps.getItem<JsonRecord>(`EVENT#${eventId}`, `PROPOSAL#${body.optimizationRunId}`);
      if (!proposal || proposal.eventId !== eventId || !isRecord(proposal.result) ||
        proposal.result.status !== "completed" || !Array.isArray(proposal.result.assignments)) {
        return error(context, 404, "OPTIMIZATION_PROPOSAL_NOT_FOUND", "A completed optimizer proposal for this event was not found.");
      }
      sourceAssignments = proposal.result.assignments as Assignment[];
      sourceOptimizationRunId = body.optimizationRunId;
    } else if (state?.currentPublishedRevisionKey && state.currentPublishedRevisionId) {
      const published = await readRevision(deps, eventId, state.currentPublishedRevisionKey);
      if (!published || published.revision.id !== state.currentPublishedRevisionId || published.revision.status !== "published") {
        return error(context, 409, "PUBLISHED_STATE_INCONSISTENT", "The current published revision pointer is invalid.");
      }
      sourceAssignments = await readAssignments(deps, eventId, published.revision.id, false);
      basedOnRevisionId = published.revision.id;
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
      version: 1, locks: { familyGroupIds: [], tableIds: [] },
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
    return context.json({ draft: revision, assignments: sourceAssignments, locks: revision.locks, lockedGuestIds: [] }, 201);
  });

  api.patch("/events/:eventId/seating/assignments", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return error(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(context, eventId, deps);
    if (isResponse(auth)) return auth;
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
}
