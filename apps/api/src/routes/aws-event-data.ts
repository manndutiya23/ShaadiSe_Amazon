import { randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import type { AppEnv } from "../app.js";
import type { AwsEventDataDependencies } from "../aws/aws-event-data-adapters.js";

type JsonRecord = Record<string, unknown>;
type Principal = { sub: string };
type EventRecord = {
  id: string;
  ownerCognitoSub: string;
  venueId: string;
};
type AuthorizedEvent = {
  principal: Principal;
  event: EventRecord;
  role: "owner" | "coordinator";
};
type StoredRecord<T> = {
  PK: string;
  SK: string;
  entityType: string;
  data: T;
};
type Guest = JsonRecord & {
  id: string;
  eventId: string;
  createdAt: string;
  updatedAt: string;
  status: "active" | "cancelled";
};
type Venue = JsonRecord & {
  id: string;
  eventId: string;
  geometryVersion: number;
  createdAt: string;
  updatedAt: string;
};
type SeatingConstraint = JsonRecord & {
  id: string;
  eventId: string;
  source: "manual" | "ai" | "preset" | "system";
  status: "pending_approval" | "active" | "rejected" | "disabled";
  createdAt: string;
  updatedAt: string;
};

const GUEST_INPUT_KEYS = [
  "fullName",
  "ageGroup",
  "familyGroupId",
  "relationshipToCouple",
  "relationshipToGuests",
  "dietaryPreference",
  "accessibility",
  "preferredCompanionIds",
  "mustNotSitWithGuestIds",
  "guardianGuestId",
  "isVip",
  "notes",
  "status",
] as const;

const GUEST_PATCH_KEYS = GUEST_INPUT_KEYS;
const VENUE_INPUT_KEYS = [
  "id",
  "eventId",
  "name",
  "venueType",
  "dimensions",
  "geometryVersion",
  "objects",
  "tables",
] as const;
const CONSTRAINT_INPUT_KEYS = [
  "type",
  "subjectType",
  "subjectIds",
  "targetObjectId",
  "priority",
  "source",
  "status",
  "description",
  "parameters",
] as const;
const CONSTRAINT_PATCH_KEYS = [
  "type",
  "subjectType",
  "subjectIds",
  "targetObjectId",
  "priority",
  "status",
  "description",
  "parameters",
] as const;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: JsonRecord, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isString(value: unknown, min = 1, max = Number.MAX_SAFE_INTEGER): value is string {
  return typeof value === "string" && value.length >= min && value.length <= max;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isDateTime(value: unknown): value is string {
  return typeof value === "string" && value.includes("T") && Number.isFinite(Date.parse(value));
}

function hasUniqueStrings(value: unknown, uuidOnly = false): value is string[] {
  return Array.isArray(value) &&
    value.every((item) => isString(item) && (!uuidOnly || isUuid(item))) &&
    new Set(value).size === value.length;
}

function validateGuest(value: unknown): value is Guest {
  if (!isRecord(value) || !hasOnlyKeys(value, [
    "id", "eventId", "fullName", "ageGroup", "familyGroupId",
    "relationshipToCouple", "relationshipToGuests", "dietaryPreference",
    "accessibility", "preferredCompanionIds", "mustNotSitWithGuestIds",
    "guardianGuestId", "isVip", "notes", "status", "createdAt", "updatedAt",
  ])) return false;

  if (
    !isUuid(value.id) ||
    !isUuid(value.eventId) ||
    !isString(value.fullName, 1, 160) ||
    !["child", "adult", "elderly"].includes(String(value.ageGroup)) ||
    !isString(value.familyGroupId, 1, 100) ||
    !isString(value.relationshipToCouple, 1, 100) ||
    !Array.isArray(value.relationshipToGuests) ||
    !["vegetarian", "non_vegetarian", "jain", "vegan"].includes(String(value.dietaryPreference)) ||
    !["active", "cancelled"].includes(String(value.status)) ||
    !isDateTime(value.createdAt) ||
    !isDateTime(value.updatedAt)
  ) return false;

  if (!value.relationshipToGuests.every((relationship) =>
    isRecord(relationship) &&
    hasOnlyKeys(relationship, ["guestId", "relationship"]) &&
    isUuid(relationship.guestId) &&
    isString(relationship.relationship, 1, 80)
  )) return false;

  if (value.accessibility !== undefined) {
    if (
      !isRecord(value.accessibility) ||
      !hasOnlyKeys(value.accessibility, ["mobilityAssistance", "wheelchairAccess", "notes"]) ||
      (value.accessibility.mobilityAssistance !== undefined && typeof value.accessibility.mobilityAssistance !== "boolean") ||
      (value.accessibility.wheelchairAccess !== undefined && typeof value.accessibility.wheelchairAccess !== "boolean") ||
      (value.accessibility.notes !== undefined && !isString(value.accessibility.notes, 0, 500))
    ) return false;
  }
  if (value.preferredCompanionIds !== undefined && !hasUniqueStrings(value.preferredCompanionIds, true)) return false;
  if (value.mustNotSitWithGuestIds !== undefined && !hasUniqueStrings(value.mustNotSitWithGuestIds, true)) return false;
  if (value.guardianGuestId !== undefined && !isUuid(value.guardianGuestId)) return false;
  if (value.isVip !== undefined && typeof value.isVip !== "boolean") return false;
  if (value.notes !== undefined && !isString(value.notes, 0, 1000)) return false;
  return true;
}

function validatePosition(value: unknown): boolean {
  return isRecord(value) &&
    hasOnlyKeys(value, ["x", "y"]) &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y);
}

function validateDimensions(value: unknown): boolean {
  return isRecord(value) &&
    hasOnlyKeys(value, ["width", "height"]) &&
    isFiniteNumber(value.width) &&
    value.width > 0 &&
    isFiniteNumber(value.height) &&
    value.height > 0;
}

function validateVenue(value: unknown): value is Venue {
  if (!isRecord(value) || !hasOnlyKeys(value, [
    "id", "eventId", "name", "venueType", "dimensions", "geometryVersion",
    "objects", "tables", "createdAt", "updatedAt",
  ])) return false;

  if (
    !isUuid(value.id) ||
    !isUuid(value.eventId) ||
    !isString(value.name, 1, 120) ||
    !["indoor", "outdoor"].includes(String(value.venueType)) ||
    !isRecord(value.dimensions) ||
    !hasOnlyKeys(value.dimensions, ["width", "height", "unit"]) ||
    !isFiniteNumber(value.dimensions.width) ||
    value.dimensions.width <= 0 ||
    !isFiniteNumber(value.dimensions.height) ||
    value.dimensions.height <= 0 ||
    value.dimensions.unit !== "meters" ||
    !Number.isInteger(value.geometryVersion) ||
    Number(value.geometryVersion) < 1 ||
    !Array.isArray(value.objects) ||
    !Array.isArray(value.tables) ||
    !isDateTime(value.createdAt) ||
    !isDateTime(value.updatedAt)
  ) return false;

  const ids = new Set<string>();
  const addId = (id: unknown): boolean => {
    if (!isUuid(id) || ids.has(id)) return false;
    ids.add(id);
    return true;
  };

  for (const object of value.objects) {
    if (
      !isRecord(object) ||
      !hasOnlyKeys(object, ["id", "type", "position", "dimensions", "rotationDegrees", "label", "properties"]) ||
      !addId(object.id) ||
      ![
        "stage", "mandap", "dance_floor", "entrance", "exit", "walkway",
        "pillar", "buffet", "service_area", "no_placement_zone", "decoration",
      ].includes(String(object.type)) ||
      !validatePosition(object.position) ||
      !validateDimensions(object.dimensions) ||
      !isFiniteNumber(object.rotationDegrees) ||
      object.rotationDegrees < -360 ||
      object.rotationDegrees > 360 ||
      (object.label !== undefined && !isString(object.label, 0, 100)) ||
      (object.properties !== undefined && !isRecord(object.properties))
    ) return false;
  }

  for (const table of value.tables) {
    if (
      !isRecord(table) ||
      !hasOnlyKeys(table, [
        "id", "label", "shape", "capacity", "position", "dimensions",
        "rotationDegrees", "locked", "chairs",
      ]) ||
      !addId(table.id) ||
      !isString(table.label, 1, 40) ||
      !["round", "rectangular", "long", "custom"].includes(String(table.shape)) ||
      !Number.isInteger(table.capacity) ||
      Number(table.capacity) < 1 ||
      Number(table.capacity) > 30 ||
      !validatePosition(table.position) ||
      !validateDimensions(table.dimensions) ||
      !isFiniteNumber(table.rotationDegrees) ||
      table.rotationDegrees < -360 ||
      table.rotationDegrees > 360 ||
      typeof table.locked !== "boolean" ||
      !Array.isArray(table.chairs)
    ) return false;

    for (const chair of table.chairs) {
      if (
        !isRecord(chair) ||
        !hasOnlyKeys(chair, ["id", "position", "rotationDegrees", "locked"]) ||
        !addId(chair.id) ||
        !validatePosition(chair.position) ||
        typeof chair.locked !== "boolean" ||
        (chair.rotationDegrees !== undefined &&
          (!isFiniteNumber(chair.rotationDegrees) || chair.rotationDegrees < -360 || chair.rotationDegrees > 360))
      ) return false;
    }
  }

  return true;
}

function validateConstraint(value: unknown): value is SeatingConstraint {
  if (!isRecord(value) || !hasOnlyKeys(value, [
    "id", "eventId", "type", "subjectType", "subjectIds", "targetObjectId",
    "priority", "source", "status", "description", "parameters", "createdAt", "updatedAt",
  ])) return false;

  if (
    !isUuid(value.id) ||
    !isUuid(value.eventId) ||
    ![
      "keep_together", "keep_apart", "near_entrance", "near_stage",
      "accessible_route", "dietary_grouping", "family_proximity",
      "age_preference", "avoid_activity_area",
    ].includes(String(value.type)) ||
    !["guest", "family_group", "relationship_group"].includes(String(value.subjectType)) ||
    !Array.isArray(value.subjectIds) ||
    value.subjectIds.length < 1 ||
    !value.subjectIds.every((id) => isString(id)) ||
    new Set(value.subjectIds).size !== value.subjectIds.length ||
    !["must", "prefer", "low"].includes(String(value.priority)) ||
    !["manual", "ai", "preset", "system"].includes(String(value.source)) ||
    !["pending_approval", "active", "rejected", "disabled"].includes(String(value.status)) ||
    !isString(value.description, 1, 500) ||
    !isDateTime(value.createdAt) ||
    !isDateTime(value.updatedAt)
  ) return false;

  if (value.targetObjectId !== undefined && !isUuid(value.targetObjectId)) return false;
  if (value.parameters !== undefined && !isRecord(value.parameters)) return false;
  return true;
}

function getPrincipal(context: Context<AppEnv>): Principal | null {
  const event = context.env?.event as import("../app.js").ApiGatewayEvent | undefined;
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  return claims && typeof claims.sub === "string" && claims.sub.length > 0
    ? { sub: claims.sub }
    : null;
}

function errorResponse(
  context: Context<AppEnv>,
  status: 400 | 401 | 403 | 404 | 409 | 503,
  code: string,
  message: string,
) {
  const requestId = context.get("requestId");
  return context.json(
    { error: { code, message, details: [] }, requestId },
    status,
    { "X-Request-Id": requestId },
  );
}

function isResponse(value: AuthorizedEvent | Response): value is Response {
  return value instanceof Response;
}

async function authorizeEvent(
  context: Context<AppEnv>,
  eventId: string,
  dependencies: AwsEventDataDependencies,
  ownerOnly = false,
): Promise<AuthorizedEvent | Response> {
  const principal = getPrincipal(context);
  if (!principal) {
    return errorResponse(context, 401, "UNAUTHENTICATED", "Sign in before accessing this event.");
  }

  const event = await dependencies.getItem<JsonRecord>("EVENT#" + eventId, "META");
  if (
    !event ||
    event.id !== eventId ||
    typeof event.ownerCognitoSub !== "string" ||
    typeof event.venueId !== "string"
  ) {
    return errorResponse(context, 404, "NOT_FOUND", "The requested event was not found.");
  }

  if (event.ownerCognitoSub === principal.sub) {
    return {
      principal,
      event: {
        id: eventId,
        ownerCognitoSub: event.ownerCognitoSub,
        venueId: event.venueId,
      },
      role: "owner",
    };
  }

  if (ownerOnly) {
    return errorResponse(context, 403, "FORBIDDEN", "Only the event owner can modify guests.");
  }

  const membership = await dependencies.getItem<JsonRecord>(
    "EVENT#" + eventId,
    "MEMBER#" + principal.sub,
  );
  if (membership?.role === "coordinator" && (membership.status === undefined || membership.status === "active")) {
    return {
      principal,
      event: {
        id: eventId,
        ownerCognitoSub: event.ownerCognitoSub,
        venueId: event.venueId,
      },
      role: "coordinator",
    };
  }

  return errorResponse(context, 403, "FORBIDDEN", "You do not have access to this event.");
}

function getDomainData<T>(item: StoredRecord<T> | null): T | null {
  return item && isRecord(item.data) ? item.data as T : null;
}

async function getGuest(
  dependencies: AwsEventDataDependencies,
  eventId: string,
  guestId: string,
): Promise<Guest | null> {
  const item = await dependencies.getItem<StoredRecord<Guest>>(
    "EVENT#" + eventId,
    "GUEST#" + guestId,
  );
  return getDomainData(item);
}

async function checkGuestReferences(
  dependencies: AwsEventDataDependencies,
  eventId: string,
  guest: Guest,
): Promise<boolean> {
  const references = new Set<string>();
  for (const relationship of guest.relationshipToGuests as JsonRecord[]) {
    references.add(String(relationship.guestId));
  }
  for (const field of ["preferredCompanionIds", "mustNotSitWithGuestIds"] as const) {
    const values = guest[field];
    if (Array.isArray(values)) for (const id of values) references.add(String(id));
  }
  if (typeof guest.guardianGuestId === "string") references.add(guest.guardianGuestId);

  if (references.has(guest.id)) return false;
  for (const guestId of references) {
    if (!(await getGuest(dependencies, eventId, guestId))) return false;
  }
  return true;
}

function parseGuestCursor(cursor: string | undefined): string | null | false {
  if (!cursor) return null;
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    if (Buffer.from(decoded, "utf8").toString("base64url") !== cursor || !decoded.startsWith("GUEST#")) {
      return false;
    }
    return decoded;
  } catch {
    return false;
  }
}

function parseLimit(value: string | undefined): number | null {
  if (value === undefined) return 50;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 100 ? parsed : null;
}

async function listAllByPrefix<T extends Record<string, unknown>>(
  dependencies: AwsEventDataDependencies,
  eventId: string,
  prefix: string,
): Promise<T[]> {
  const all: T[] = [];
  let cursor: { PK: string; SK: string } | undefined;
  do {
    const page = await dependencies.queryItems<T>("EVENT#" + eventId, prefix, 100, cursor);
    all.push(...page.items);
    cursor = page.lastEvaluatedKey;
  } while (cursor);
  return all;
}

function venueObjectIds(venue: Venue): Set<string> {
  return new Set((venue.objects as JsonRecord[]).map((object) => String(object.id)));
}

async function checkConstraintReferences(
  dependencies: AwsEventDataDependencies,
  eventId: string,
  venueId: string,
  constraint: SeatingConstraint,
): Promise<boolean> {
  if (constraint.subjectType === "guest") {
    for (const guestId of constraint.subjectIds as string[]) {
      if (!isUuid(guestId) || !(await getGuest(dependencies, eventId, guestId))) return false;
    }
  }

  if (typeof constraint.targetObjectId === "string") {
    const venueItem = await dependencies.getItem<StoredRecord<Venue>>(
      "EVENT#" + eventId,
      "VENUE#" + venueId,
    );
    const venue = getDomainData(venueItem);
    if (!venue || venue.eventId !== eventId) return false;
    if (!venueObjectIds(venue).has(constraint.targetObjectId)) return false;
  }
  return true;
}

export function registerAwsEventDataRoutes(
  api: Hono<AppEnv>,
  dependencies: AwsEventDataDependencies,
): void {
  const now = dependencies.now ?? (() => new Date());
  const newId = dependencies.newId ?? randomUUID;

  api.get("/events/:eventId/guests", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    }
    const authorization = await authorizeEvent(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;

    const limit = parseLimit(context.req.query("limit"));
    const startKey = parseGuestCursor(context.req.query("cursor"));
    if (limit === null || startKey === false) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Provide a limit from 1 to 100 and a valid pagination cursor.");
    }

    const page = await dependencies.queryItems<StoredRecord<Guest>>(
      "EVENT#" + eventId,
      "GUEST#",
      limit,
      startKey ? { PK: "EVENT#" + eventId, SK: startKey } : undefined,
    );
    const guests = page.items
      .map((item) => getDomainData(item))
      .filter((guest): guest is Guest => guest !== null);

    return context.json({
      guests,
      nextCursor: page.lastEvaluatedKey
        ? Buffer.from(page.lastEvaluatedKey.SK, "utf8").toString("base64url")
        : null,
    });
  });

  api.post("/events/:eventId/guests", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    }
    const authorization = await authorizeEvent(context, eventId, dependencies, true);
    if (isResponse(authorization)) return authorization;

    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !hasOnlyKeys(body, GUEST_INPUT_KEYS)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The guest request contains unsupported fields.");
    }

    const timestamp = now().toISOString();
    const guestCandidate: JsonRecord = {
      ...body,
      relationshipToGuests: body.relationshipToGuests ?? [],
      status: body.status ?? "active",
      id: newId(),
      eventId,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    if (!validateGuest(guestCandidate)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The guest does not match the canonical Guest schema.");
    }
    const guest = guestCandidate;
    if (!(await checkGuestReferences(dependencies, eventId, guest))) {
      return errorResponse(context, 400, "INVALID_GUEST_REFERENCE", "Every related guest must already belong to this event.");
    }

    const created = await dependencies.putItem({
      PK: "EVENT#" + eventId,
      SK: "GUEST#" + guest.id,
      entityType: "GUEST",
      data: guest,
    }, { kind: "absent" });

    if (!created) {
      return errorResponse(context, 409, "GUEST_ID_CONFLICT", "A guest with this ID already exists.");
    }
    return context.json({ guest }, 201);
  });

  api.patch("/events/:eventId/guests/:guestId", async (context) => {
    const eventId = context.req.param("eventId");
    const guestId = context.req.param("guestId");
    if (!isUuid(eventId) || !isUuid(guestId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event and guest IDs must be UUIDs.");
    }
    const authorization = await authorizeEvent(context, eventId, dependencies, true);
    if (isResponse(authorization)) return authorization;

    const existingItem = await dependencies.getItem<StoredRecord<Guest>>(
      "EVENT#" + eventId,
      "GUEST#" + guestId,
    );
    const existing = getDomainData(existingItem);
    if (!existing) return errorResponse(context, 404, "NOT_FOUND", "The requested guest was not found.");

    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || Object.keys(body).length === 0 || !hasOnlyKeys(body, GUEST_PATCH_KEYS)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The guest update contains unsupported or missing fields.");
    }

    const guest = {
      ...existing,
      ...body,
      updatedAt: now().toISOString(),
    } as Guest;
    if (!validateGuest(guest) || guest.id !== guestId || guest.eventId !== eventId) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The updated guest does not match the canonical Guest schema.");
    }
    if (!(await checkGuestReferences(dependencies, eventId, guest))) {
      return errorResponse(context, 400, "INVALID_GUEST_REFERENCE", "Every related guest must already belong to this event.");
    }

    const saved = await dependencies.putItem({
      PK: "EVENT#" + eventId,
      SK: "GUEST#" + guestId,
      entityType: "GUEST",
      data: guest,
    }, { kind: "updatedAt", expected: existing.updatedAt });

    if (!saved) {
      return errorResponse(context, 409, "GUEST_UPDATE_CONFLICT", "The guest changed while this update was being saved. Reload and retry.");
    }
    return context.json({ guest });
  });

  api.delete("/events/:eventId/guests/:guestId", async (context) => {
    const eventId = context.req.param("eventId");
    const guestId = context.req.param("guestId");
    if (!isUuid(eventId) || !isUuid(guestId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event and guest IDs must be UUIDs.");
    }
    const authorization = await authorizeEvent(context, eventId, dependencies, true);
    if (isResponse(authorization)) return authorization;

    const existingItem = await dependencies.getItem<StoredRecord<Guest>>(
      "EVENT#" + eventId,
      "GUEST#" + guestId,
    );
    const existing = getDomainData(existingItem);
    if (!existing) return errorResponse(context, 404, "NOT_FOUND", "The requested guest was not found.");
    if (existing.status === "cancelled") return context.json({ guest: existing });

    // Soft-cancel instead of physically deleting: historical assignments and
    // other guests' relationship references continue to resolve.
    const guest = { ...existing, status: "cancelled", updatedAt: now().toISOString() } as Guest;
    const saved = await dependencies.putItem({
      PK: "EVENT#" + eventId,
      SK: "GUEST#" + guestId,
      entityType: "GUEST",
      data: guest,
    }, { kind: "updatedAt", expected: existing.updatedAt });

    if (!saved) {
      return errorResponse(context, 409, "GUEST_UPDATE_CONFLICT", "The guest changed while cancellation was being saved. Reload and retry.");
    }
    return context.json({ guest });
  });

  api.get("/events/:eventId/venue", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    }
    const authorization = await authorizeEvent(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;

    const venueItem = await dependencies.getItem<StoredRecord<Venue>>(
      "EVENT#" + eventId,
      "VENUE#" + authorization.event.venueId,
    );
    const venue = getDomainData(venueItem);
    if (!venue) return errorResponse(context, 404, "NOT_FOUND", "The venue has not been saved yet.");
    return context.json({ venue });
  });

  api.put("/events/:eventId/venue", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    }
    const authorization = await authorizeEvent(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;

    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !hasOnlyKeys(body, VENUE_INPUT_KEYS)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The venue request contains unsupported fields.");
    }
    if (body.id !== authorization.event.venueId || body.eventId !== eventId) {
      return errorResponse(context, 409, "VENUE_MISMATCH", "The venue ID and event ID must match the event record.");
    }

    const key = "EVENT#" + eventId;
    const sortKey = "VENUE#" + authorization.event.venueId;
    const existingItem = await dependencies.getItem<StoredRecord<Venue>>(key, sortKey);
    const existing = getDomainData(existingItem);
    const incomingVersion = body.geometryVersion;
    if (!Number.isInteger(incomingVersion) || Number(incomingVersion) < 1) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "geometryVersion must be a positive integer.");
    }
    if (!existing && incomingVersion !== 1) {
      return errorResponse(context, 409, "VENUE_VERSION_CONFLICT", "A new venue must start at geometryVersion 1.");
    }
    if (existing && incomingVersion !== existing.geometryVersion + 1) {
      return errorResponse(context, 409, "VENUE_VERSION_CONFLICT", "The venue geometry is stale. Reload the latest venue before saving.");
    }

    const timestamp = now().toISOString();
    const venue: Venue = {
      ...body,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    } as Venue;
    if (!validateVenue(venue) || venue.id !== authorization.event.venueId || venue.eventId !== eventId) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The venue does not match the canonical Venue and nested geometry schemas.");
    }

    if (existing) {
      const nextObjectIds = venueObjectIds(venue);
      const constraintItems = await listAllByPrefix<StoredRecord<SeatingConstraint>>(
        dependencies,
        eventId,
        "CONSTRAINT#",
      );
      for (const item of constraintItems) {
        const constraint = getDomainData(item);
        if (
          constraint &&
          typeof constraint.targetObjectId === "string" &&
          !nextObjectIds.has(constraint.targetObjectId)
        ) {
          return errorResponse(context, 409, "VENUE_OBJECT_IN_USE", "A venue object referenced by a seating constraint cannot be removed.");
        }
      }
    }

    const saved = await dependencies.putItem({
      PK: key,
      SK: sortKey,
      entityType: "VENUE",
      data: venue,
    }, existing
      ? { kind: "geometryVersion", expected: existing.geometryVersion }
      : { kind: "absent" });

    if (!saved) {
      return errorResponse(context, 409, "VENUE_VERSION_CONFLICT", "The venue changed while this geometry update was being saved. Reload and retry.");
    }
    return context.json({ venue }, existing ? 200 : 201);
  });

  api.get("/events/:eventId/constraints", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    }
    const authorization = await authorizeEvent(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;

    const items = await listAllByPrefix<StoredRecord<SeatingConstraint>>(
      dependencies,
      eventId,
      "CONSTRAINT#",
    );
    const constraints = items
      .map((item) => getDomainData(item))
      .filter((constraint): constraint is SeatingConstraint => constraint !== null);
    return context.json({ constraints });
  });

  api.post("/events/:eventId/constraints", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    }
    const authorization = await authorizeEvent(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;

    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !hasOnlyKeys(body, CONSTRAINT_INPUT_KEYS)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The constraint request contains unsupported fields.");
    }
    if (body.source === "ai" && body.status === "active") {
      return errorResponse(context, 400, "AI_CONSTRAINT_REQUIRES_APPROVAL", "AI-generated constraints must be saved as pending_approval first.");
    }

    const timestamp = now().toISOString();
    const constraint: SeatingConstraint = {
      ...body,
      id: newId(),
      eventId,
      createdAt: timestamp,
      updatedAt: timestamp,
    } as SeatingConstraint;
    if (!validateConstraint(constraint)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The constraint does not match the canonical SeatingConstraint schema.");
    }
    if (!(await checkConstraintReferences(dependencies, eventId, authorization.event.venueId, constraint))) {
      return errorResponse(context, 400, "INVALID_CONSTRAINT_REFERENCE", "Referenced guests or venue objects must exist in this event.");
    }

    const created = await dependencies.putItem({
      PK: "EVENT#" + eventId,
      SK: "CONSTRAINT#" + constraint.id,
      entityType: "SEATING_CONSTRAINT",
      data: constraint,
    }, { kind: "absent" });
    if (!created) {
      return errorResponse(context, 409, "CONSTRAINT_ID_CONFLICT", "A constraint with this ID already exists.");
    }
    return context.json({ constraint }, 201);
  });

  api.patch("/events/:eventId/constraints/:constraintId", async (context) => {
    const eventId = context.req.param("eventId");
    const constraintId = context.req.param("constraintId");
    if (!isUuid(eventId) || !isUuid(constraintId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event and constraint IDs must be UUIDs.");
    }
    const authorization = await authorizeEvent(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;

    const existingItem = await dependencies.getItem<StoredRecord<SeatingConstraint>>(
      "EVENT#" + eventId,
      "CONSTRAINT#" + constraintId,
    );
    const existing = getDomainData(existingItem);
    if (!existing) return errorResponse(context, 404, "NOT_FOUND", "The requested constraint was not found.");

    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || Object.keys(body).length === 0 || !hasOnlyKeys(body, CONSTRAINT_PATCH_KEYS)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The constraint update contains unsupported or missing fields.");
    }

    const constraint = {
      ...existing,
      ...body,
      updatedAt: now().toISOString(),
    } as SeatingConstraint;
    if (!validateConstraint(constraint) || constraint.id !== constraintId || constraint.eventId !== eventId) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The updated constraint does not match the canonical SeatingConstraint schema.");
    }
    if (!(await checkConstraintReferences(dependencies, eventId, authorization.event.venueId, constraint))) {
      return errorResponse(context, 400, "INVALID_CONSTRAINT_REFERENCE", "Referenced guests or venue objects must exist in this event.");
    }

    // A pending AI rule stays pending unless an authenticated user explicitly
    // changes status through this PATCH endpoint.
    const saved = await dependencies.putItem({
      PK: "EVENT#" + eventId,
      SK: "CONSTRAINT#" + constraintId,
      entityType: "SEATING_CONSTRAINT",
      data: constraint,
    }, { kind: "updatedAt", expected: existing.updatedAt });
    if (!saved) {
      return errorResponse(context, 409, "CONSTRAINT_UPDATE_CONFLICT", "The constraint changed while this update was being saved. Reload and retry.");
    }
    return context.json({ constraint });
  });
}
