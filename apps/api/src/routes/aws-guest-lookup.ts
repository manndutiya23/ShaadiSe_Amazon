import { createHash, randomBytes } from "node:crypto";
import type { Context, Hono } from "hono";
import type { AppEnv } from "../app.js";
import type {
  AwsGuestLookupDependencies,
  AwsGuestLookupPointerCondition,
} from "../aws/aws-guest-lookup-adapters.js";

type JsonRecord = Record<string, unknown>;
type Principal = { sub: string };
type EventRecord = { id: string; ownerCognitoSub: string; venueId: string; status?: string; name?: string };
type Stored<T> = { PK: string; SK: string; entityType: string; data: T; expiresAt?: number };
type Guest = JsonRecord & { id: string; eventId: string; fullName: string; status: "active" | "cancelled" };
type InvitationPointer = JsonRecord & {
  eventId: string;
  guestId: string;
  tokenHash: string;
  status: "active" | "revoked";
  createdAt: string;
  updatedAt: string;
  expiresAt: number;
  version: number;
};
type LookupTokenRecord = JsonRecord & {
  eventId: string;
  guestId: string;
  status: "active";
  pointerVersion: number;
  createdAt: string;
  expiresAt: number;
};
type LookupSettings = JsonRecord & {
  showTableCompanions: boolean;
  version: number;
  updatedAt: string;
  updatedByCognitoSub: string;
};

const MAX_INVITATIONS_PER_BATCH = 500;
const TOKEN_PREFIX = "gst_";
const TOKEN_TTL_DAYS = 365;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function onlyKeys(value: JsonRecord, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}
function getPrincipal(context: Context<AppEnv>): Principal | null {
  const event = context.env?.event as import("../app.js").ApiGatewayEvent | undefined;
  const sub = event?.requestContext?.authorizer?.jwt?.claims?.sub;
  return typeof sub === "string" && sub.length > 0 ? { sub } : null;
}
function isResponse(value: { principal: Principal; event: EventRecord } | Response): value is Response {
  return value instanceof Response;
}
function errorResponse(
  context: Context<AppEnv>,
  status: 400 | 401 | 403 | 404 | 409 | 413 | 503,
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
function getData<T>(item: Stored<T> | null): T | null {
  return item && isRecord(item.data) ? item.data as T : null;
}
async function authorizeOwner(
  context: Context<AppEnv>,
  eventId: string,
  deps: AwsGuestLookupDependencies,
): Promise<{ principal: Principal; event: EventRecord } | Response> {
  const user = getPrincipal(context);
  if (!user) return errorResponse(context, 401, "UNAUTHENTICATED", "Sign in before managing guest invitations.");
  const event = await deps.getItem<JsonRecord>(`EVENT#${eventId}`, "META");
  if (!event || event.id !== eventId || typeof event.ownerCognitoSub !== "string" || event.ownerCognitoSub !== user.sub ||
    typeof event.venueId !== "string") {
    return errorResponse(context, 404, "NOT_FOUND", "The requested event was not found.");
  }
  if (event.status === "archived") return errorResponse(context, 409, "EVENT_ARCHIVED", "Archived events cannot manage guest invitations.");
  return {
    principal: user,
    event: {
      id: eventId,
      ownerCognitoSub: event.ownerCognitoSub,
      venueId: event.venueId,
      ...(typeof event.name === "string" ? { name: event.name } : {}),
      ...(typeof event.status === "string" ? { status: event.status } : {}),
    },
  };
}
async function listAllByPrefix<T extends Record<string, unknown>>(
  deps: AwsGuestLookupDependencies,
  PK: string,
  prefix: string,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: { PK: string; SK: string } | undefined;
  do {
    const page = await deps.queryItems<T>(PK, prefix, 100, cursor);
    items.push(...page.items);
    cursor = page.lastEvaluatedKey;
  } while (cursor);
  return items;
}
function tokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
function createToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}
function tokenTtlDays(): number {
  const configured = Number(process.env.SHAADISE_GUEST_LOOKUP_TTL_DAYS ?? TOKEN_TTL_DAYS);
  return Number.isInteger(configured) && configured >= 30 && configured <= 730
    ? configured
    : TOKEN_TTL_DAYS;
}
function pointerKey(eventId: string, guestId: string) {
  return { PK: `EVENT#${eventId}`, SK: `GUEST_LOOKUP#${guestId}` };
}
function settingsKey(eventId: string) {
  return { PK: `EVENT#${eventId}`, SK: "GUEST_LOOKUP#SETTINGS" };
}
function lookupSettings(value: unknown): LookupSettings | null {
  if (!isRecord(value) || typeof value.showTableCompanions !== "boolean" ||
    !Number.isInteger(value.version) || Number(value.version) < 1 ||
    typeof value.updatedAt !== "string" || typeof value.updatedByCognitoSub !== "string") return null;
  return value as LookupSettings;
}


type PublishedRevision = JsonRecord & {
  id: string; eventId: string; revisionNumber: number; status: string; publishedAt?: string;
};
type PublishedAssignment = JsonRecord & { guestId: string; tableId: string; chairId?: string };
type LookupVenue = JsonRecord & {
  id: string; eventId: string; name: string; geometryVersion: number;
  dimensions: { width: number; height: number; unit: "meters" };
  objects: JsonRecord[];
  tables: JsonRecord[];
};
type PublicMapObject = {
  type: "stage" | "mandap" | "dance_floor" | "entrance" | "exit" | "walkway" |
    "pillar" | "buffet" | "service_area" | "no_placement_zone" | "decoration";
  label: string;
  position: { x: number; y: number };
  dimensions: { width: number; height: number };
  rotationDegrees: number;
};
type PublicMapTable = {
  label: string;
  shape: "round" | "rectangular" | "long" | "custom";
  position: { x: number; y: number };
  dimensions: { width: number; height: number };
  rotationDegrees: number;
  chairs: Array<{ position: { x: number; y: number } }>;
};
function publicNotFound(context: Context<AppEnv>) {
  const requestId = context.get("requestId");
  return context.json({
    error: {
      code: "GUEST_LOOKUP_NOT_FOUND",
      message: "We couldn't find a published seating assignment for this invitation. Check the invitation link or contact the event team.",
      details: [],
    },
    requestId,
  }, 404, {
    "X-Request-Id": requestId,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  });
}
function isLookupToken(value: unknown): value is string {
  return typeof value === "string" && /^gst_[A-Za-z0-9_-]{43}$/.test(value);
}
function revisionSortKey(revision: PublishedRevision): string {
  return `REVISION#${String(revision.revisionNumber).padStart(6, "0")}#${revision.id}`;
}
function safePosition(value: unknown): { x: number; y: number } | null {
  if (!isRecord(value) || typeof value.x !== "number" || !Number.isFinite(value.x) ||
    typeof value.y !== "number" || !Number.isFinite(value.y)) return null;
  return { x: value.x, y: value.y };
}
function chairNumber(chairs: unknown, chairId: unknown): number | null {
  if (typeof chairId !== "string" || !Array.isArray(chairs)) return null;
  const index = chairs.findIndex((chair) => isRecord(chair) && chair.id === chairId);
  return index >= 0 ? index + 1 : null;
}
async function resolveGuestInvitation(
  context: Context<AppEnv>,
  token: unknown,
  deps: AwsGuestLookupDependencies,
  now: () => Date,
): Promise<Response> {
  if (!isLookupToken(token)) return publicNotFound(context);
  const secretHash = tokenHash(token);
  const lookupItem = await deps.getItem<Stored<LookupTokenRecord>>(`LOOKUP#${secretHash}`, "RECORD");
  const lookup = getData(lookupItem);
  const currentSeconds = Math.floor(now().getTime() / 1000);
  if (!lookupItem || lookupItem.entityType !== "GUEST_LOOKUP_TOKEN" ||
    !lookup || lookup.status !== "active" || !isUuid(lookup.eventId) || !isUuid(lookup.guestId) ||
    !Number.isInteger(lookup.expiresAt) || lookup.expiresAt <= currentSeconds ||
    lookupItem.expiresAt !== lookup.expiresAt || !Number.isInteger(lookup.pointerVersion)) {
    return publicNotFound(context);
  }

  const PK = `EVENT#${lookup.eventId}`;
  const [event, guestItem, pointerItem, seatingStateItem] = await Promise.all([
    deps.getItem<JsonRecord>(PK, "META"),
    deps.getItem<Stored<Guest>>(PK, `GUEST#${lookup.guestId}`),
    deps.getItem<Stored<InvitationPointer>>(PK, `GUEST_LOOKUP#${lookup.guestId}`),
    deps.getItem<Stored<JsonRecord>>(PK, "SEATING#STATE"),
  ]);
  const guest = getData(guestItem);
  const pointer = getData(pointerItem);
  const state = getData(seatingStateItem);
  if (!event || event.id !== lookup.eventId || event.status === "archived" ||
    !guest || guest.id !== lookup.guestId || guest.eventId !== lookup.eventId || guest.status !== "active" ||
    !pointerItem || pointerItem.entityType !== "GUEST_LOOKUP" || !pointer ||
    pointer.status !== "active" || pointer.tokenHash !== secretHash ||
    pointer.version !== lookup.pointerVersion || pointer.expiresAt !== lookup.expiresAt ||
    pointer.expiresAt <= currentSeconds ||
    !state || !isUuid(state.currentPublishedRevisionId) ||
    typeof state.currentPublishedRevisionKey !== "string") {
    return publicNotFound(context);
  }

  const revisionItem = await deps.getItem<Stored<PublishedRevision>>(PK, state.currentPublishedRevisionKey);
  const revision = getData(revisionItem);
  if (!revisionItem || revisionItem.entityType !== "PLAN_REVISION" ||
    !revision || revision.id !== state.currentPublishedRevisionId || revision.eventId !== lookup.eventId ||
    revision.status !== "published" || revisionSortKey(revision) !== state.currentPublishedRevisionKey) {
    return publicNotFound(context);
  }

  const [assignmentItem, venueItem] = await Promise.all([
    deps.getItem<Stored<PublishedAssignment>>(PK, `ASSIGNMENT#${revision.id}#${guest.id}`),
    deps.getItem<Stored<LookupVenue>>(PK, `VENUE#${String(event.venueId ?? "")}`),
  ]);
  const assignment = getData(assignmentItem);
  const venue = getData(venueItem);
  if (!assignmentItem || assignmentItem.entityType !== "SEATING_ASSIGNMENT" ||
    !assignment || assignment.guestId !== guest.id || !isUuid(assignment.tableId) ||
    !venueItem || venueItem.entityType !== "VENUE" ||
    !venue || venue.eventId !== lookup.eventId || venue.id !== event.venueId ||
    !Array.isArray(venue.tables) || !Array.isArray(venue.objects) ||
    !isRecord(venue.dimensions) || venue.dimensions.unit !== "meters") {
    return publicNotFound(context);
  }

  if (typeof venue.name !== "string" || !venue.name ||
    !Number.isInteger(venue.geometryVersion) ||
    venue.geometryVersion !== revision.venueGeometryVersion ||
    !Number.isInteger(revision.revisionNumber) || revision.revisionNumber < 1 ||
    (revision.publishedAt !== undefined && typeof revision.publishedAt !== "string")) {
    return publicNotFound(context);
  }
  const table = venue.tables.find((item) => isRecord(item) && item.id === assignment.tableId);
  if (!table || typeof table.label !== "string" || !table.label ||
    !["round", "rectangular", "long", "custom"].includes(String(table.shape)) ||
    !Array.isArray(table.chairs) || !isRecord(table.dimensions) ||
    typeof table.dimensions.width !== "number" || !Number.isFinite(table.dimensions.width) || table.dimensions.width <= 0 ||
    typeof table.dimensions.height !== "number" || !Number.isFinite(table.dimensions.height) || table.dimensions.height <= 0) {
    return publicNotFound(context);
  }
  const assignedSeatNumber = assignment.chairId === undefined ? null : chairNumber(table.chairs, assignment.chairId);
  if (assignment.chairId !== undefined && assignedSeatNumber === null) return publicNotFound(context);
  const tablePosition = safePosition(table.position);
  if (!tablePosition || !isRecord(venue.dimensions) ||
    typeof venue.dimensions.width !== "number" || !Number.isFinite(venue.dimensions.width) ||
    typeof venue.dimensions.height !== "number" || !Number.isFinite(venue.dimensions.height)) {
    return publicNotFound(context);
  }
  const entrancePoints = venue.objects
    .filter((object) => isRecord(object) && object.type === "entrance")
    .map((object) => ({
      label: typeof object.label === "string" && object.label.length > 0 ? object.label : "Entrance",
      position: safePosition(object.position),
    }))
    .filter((object): object is { label: string; position: { x: number; y: number } } => object.position !== null);
  const nearestEntrance = tablePosition && entrancePoints.length
    ? entrancePoints.map((entrance) => ({
        ...entrance,
        distance: Math.hypot(entrance.position.x - tablePosition.x, entrance.position.y - tablePosition.y),
      })).sort((a, b) => a.distance - b.distance)[0]
    : null;

  const settingsItem = await deps.getItem<Stored<LookupSettings>>(PK, "GUEST_LOOKUP#SETTINGS");
  const settings = lookupSettings(getData(settingsItem));
  const showCompanions = settings?.showTableCompanions === true;
  let tableCompanions: Array<{ name: string; seatNumber: number | null }> | undefined;
  if (showCompanions) {
    const assignments = await listAllByPrefix<Stored<PublishedAssignment>>(
      deps, PK, `ASSIGNMENT#${revision.id}#`,
    );
    const companionAssignments = assignments
      .filter((item) => item.entityType === "SEATING_ASSIGNMENT")
      .map((item) => getData(item))
      .filter((item): item is PublishedAssignment => item !== null &&
        item.guestId !== guest.id && item.tableId === assignment.tableId && isUuid(item.guestId));
    const companionRows = await Promise.all(companionAssignments.map(async (companion) => {
      const item = await deps.getItem<Stored<Guest>>(PK, `GUEST#${companion.guestId}`);
      const record = getData(item);
      if (!record || record.status !== "active" || record.eventId !== lookup.eventId) return null;
      const seat = companion.chairId === undefined ? null : chairNumber(table.chairs, companion.chairId);
      if (companion.chairId !== undefined && seat === null) return null;
      return { name: record.fullName, seatNumber: seat };
    }));
    tableCompanions = companionRows
      .filter((item): item is { name: string; seatNumber: number | null } => item !== null)
      .sort((a, b) => (a.seatNumber ?? Number.MAX_SAFE_INTEGER) - (b.seatNumber ?? Number.MAX_SAFE_INTEGER));
  }

  // Fail closed if a publication was atomically switched while this lookup
  // was assembling the response; callers can simply retry against the new plan.
  const [latestStateItem, latestPointerItem, latestGuestItem, latestVenueItem, latestEventItem, latestSettingsItem] = await Promise.all([
    deps.getItem<Stored<JsonRecord>>(PK, "SEATING#STATE"),
    deps.getItem<Stored<InvitationPointer>>(PK, `GUEST_LOOKUP#${guest.id}`),
    deps.getItem<Stored<Guest>>(PK, `GUEST#${guest.id}`),
    deps.getItem<Stored<LookupVenue>>(PK, `VENUE#${String(event.venueId)}`),
    deps.getItem<JsonRecord>(PK, "META"),
    deps.getItem<Stored<LookupSettings>>(PK, "GUEST_LOOKUP#SETTINGS"),
  ]);
  const latestState = getData(latestStateItem);
  const latestPointer = getData(latestPointerItem);
  const latestGuest = getData(latestGuestItem);
  const latestVenue = getData(latestVenueItem);
  const latestSettings = lookupSettings(getData(latestSettingsItem));
  if (latestState?.currentPublishedRevisionId !== revision.id ||
    latestState.currentPublishedRevisionKey !== state.currentPublishedRevisionKey ||
    latestPointer?.status !== "active" ||
    latestPointer.tokenHash !== secretHash ||
    latestPointer.version !== lookup.pointerVersion ||
    latestPointer.expiresAt !== lookup.expiresAt ||
    latestPointer.expiresAt <= currentSeconds ||
    latestGuest?.status !== "active" ||
    latestGuest.eventId !== lookup.eventId ||
    latestVenue?.geometryVersion !== revision.venueGeometryVersion ||
    latestEventItem?.status === "archived") {
    return publicNotFound(context);
  }
  const includeTableCompanions = showCompanions && latestSettings?.showTableCompanions === true;

  const distance = nearestEntrance ? Math.round(nearestEntrance.distance * 10) / 10 : null;
  const publicObjects: PublicMapObject[] = venue.objects
    .filter((object) => isRecord(object) &&
      ["stage", "mandap", "dance_floor", "entrance", "exit", "walkway", "pillar", "buffet", "service_area", "no_placement_zone", "decoration"].includes(String(object.type)))
    .map((object) => {
      const position = safePosition(object.position);
      if (!position || !isRecord(object.dimensions) ||
        typeof object.dimensions.width !== "number" || !Number.isFinite(object.dimensions.width) || object.dimensions.width <= 0 ||
        typeof object.dimensions.height !== "number" || !Number.isFinite(object.dimensions.height) || object.dimensions.height <= 0) return null;
      return {
        type: object.type as PublicMapObject["type"],
        label: typeof object.label === "string" && object.label.length > 0 ? object.label : String(object.type),
        position,
        dimensions: { width: object.dimensions.width, height: object.dimensions.height },
        rotationDegrees: typeof object.rotationDegrees === "number" && Number.isFinite(object.rotationDegrees) ? object.rotationDegrees : 0,
      };
    })
    .filter((object): object is PublicMapObject => object !== null);
  const publicTables: PublicMapTable[] = venue.tables
    .filter((item) => isRecord(item) && typeof item.label === "string" &&
      ["round", "rectangular", "long", "custom"].includes(String(item.shape)))
    .map((item) => {
      const position = safePosition(item.position);
      if (!position || !isRecord(item.dimensions) ||
        typeof item.dimensions.width !== "number" || !Number.isFinite(item.dimensions.width) || item.dimensions.width <= 0 ||
        typeof item.dimensions.height !== "number" || !Number.isFinite(item.dimensions.height) || item.dimensions.height <= 0 ||
        !Array.isArray(item.chairs)) return null;
      const chairs = item.chairs.map((chair) => isRecord(chair) ? safePosition(chair.position) : null);
      if (chairs.some((chair) => chair === null)) return null;
      return {
        label: String(item.label),
        shape: item.shape as PublicMapTable["shape"],
        position,
        dimensions: { width: item.dimensions.width, height: item.dimensions.height },
        rotationDegrees: typeof item.rotationDegrees === "number" && Number.isFinite(item.rotationDegrees) ? item.rotationDegrees : 0,
        chairs: chairs.map((chair) => ({ position: chair! })),
      };
    })
    .filter((item): item is PublicMapTable => item !== null);
  const destinationTableIndex = venue.tables.findIndex((item) => isRecord(item) && item.id === assignment.tableId);
  if (destinationTableIndex < 0 || publicTables.length !== venue.tables.length ||
    publicObjects.length !== venue.objects.length) {
    return publicNotFound(context);
  }
  const response = {
    event: { name: typeof event.name === "string" ? event.name : "Wedding celebration" },
    guest: { name: guest.fullName },
    assignment: {
      tableLabel: table.label,
      seatNumber: assignedSeatNumber,
    },
    venueMap: {
      venueName: venue.name,
      dimensions: venue.dimensions,
      objects: publicObjects,
      tables: publicTables,
      destination: {
        tableIndex: destinationTableIndex,
        seatIndex: assignedSeatNumber === null ? null : assignedSeatNumber - 1,
      },
      entrances: entrancePoints,
    },
    directions: {
      nearestEntrance: nearestEntrance ? nearestEntrance.label : null,
      approximateStraightLineDistanceMeters: distance,
      note: "This is a straight-line estimate, not an indoor walking route or accessibility guarantee. Follow venue signage.",
    },
    publishedRevision: {
      revisionNumber: revision.revisionNumber,
      publishedAt: revision.publishedAt ?? null,
    },
    ...(includeTableCompanions && tableCompanions !== undefined ? { tableCompanions } : {}),
  };
  const requestId = context.get("requestId");
  return context.json(response, 200, {
    "X-Request-Id": requestId,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  });
}

export function registerAwsGuestLookupRoutes(api: Hono<AppEnv>, deps: AwsGuestLookupDependencies): void {
  const now = deps.now ?? (() => new Date());

  api.get("/events/:eventId/guest-invitations", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorizeOwner(context, eventId, deps);
    if (isResponse(auth)) return auth;

    const [pointers, guests] = await Promise.all([
      listAllByPrefix<Stored<InvitationPointer>>(deps, `EVENT#${eventId}`, "GUEST_LOOKUP#"),
      listAllByPrefix<Stored<Guest>>(deps, `EVENT#${eventId}`, "GUEST#"),
    ]);
    const guestById = new Map(guests.map((item) => getData(item)).filter((guest): guest is Guest => guest !== null).map((guest) => [guest.id, guest]));
    const timestamp = Math.floor(now().getTime() / 1000);
    const invitations = pointers
      .map((item) => getData(item))
      .filter((pointer): pointer is InvitationPointer => pointer !== null && isUuid(pointer.guestId))
      .map((pointer) => {
        const guest = guestById.get(pointer.guestId);
        return {
          guestId: pointer.guestId,
          guestName: guest?.fullName ?? "Unknown guest",
          status: pointer.status === "active" && pointer.expiresAt <= timestamp ? "expired" : pointer.status,
          expiresAt: new Date(pointer.expiresAt * 1000).toISOString(),
          updatedAt: pointer.updatedAt,
        };
      })
      .sort((a, b) => a.guestName.localeCompare(b.guestName));
    return context.json({ invitations, count: invitations.length });
  });

  api.post("/events/:eventId/guest-invitations", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorizeOwner(context, eventId, deps);
    if (isResponse(auth)) return auth;

    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !onlyKeys(body, ["guestIds", "reissue"]) ||
      (body.guestIds !== undefined && (!Array.isArray(body.guestIds) || body.guestIds.length < 1 ||
        body.guestIds.length > MAX_INVITATIONS_PER_BATCH || !body.guestIds.every(isUuid) ||
        new Set(body.guestIds).size !== body.guestIds.length)) ||
      (body.reissue !== undefined && typeof body.reissue !== "boolean")) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Provide 1–500 unique guestIds, or omit guestIds to issue for all active guests. reissue must be a boolean.");
    }

    const allGuests = await listAllByPrefix<Stored<Guest>>(deps, `EVENT#${eventId}`, "GUEST#");
    const guestRecords = allGuests.map((item) => getData(item)).filter((guest): guest is Guest => guest !== null);
    if (guestRecords.length > MAX_INVITATIONS_PER_BATCH && body.guestIds === undefined) {
      return errorResponse(context, 413, "INVITATION_BATCH_TOO_LARGE", "This event has more than 500 guest records. Issue invitations in batches of up to 500 guest IDs.");
    }
    const requestedGuests = body.guestIds === undefined
      ? guestRecords.filter((guest) => guest.status === "active")
      : (body.guestIds as string[]).map((id) => guestRecords.find((guest) => guest.id === id)).filter((guest): guest is Guest => guest !== undefined);
    const missingIds = body.guestIds === undefined
      ? []
      : (body.guestIds as string[]).filter((id) => !guestRecords.some((guest) => guest.id === id));
    const skipped: Array<{ guestId: string; guestName?: string; reason: string }> = missingIds.map((guestId) => ({ guestId, reason: "GUEST_NOT_FOUND" }));
    const invitations: Array<{ guestId: string; guestName: string; guestLinkPath: string; expiresAt: string }> = [];
    const nowDate = now();
    const nowSeconds = Math.floor(nowDate.getTime() / 1000);
    const expirySeconds = nowSeconds + tokenTtlDays() * 24 * 60 * 60;
    const expiryIso = new Date(expirySeconds * 1000).toISOString();
    const reissue = body.reissue === true;

    // Bound concurrency so a 400–500 guest event can be issued without a burst
    // of hundreds of DynamoDB requests or timing out the API Lambda.
    for (let offset = 0; offset < requestedGuests.length; offset += 20) {
      const chunk = requestedGuests.slice(offset, offset + 20);
      const results = await Promise.all(chunk.map(async (guest) => {
        if (guest.status !== "active") return { kind: "skip" as const, guest, reason: "GUEST_CANCELLED" };
        const key = pointerKey(eventId, guest.id);
        const existingItem = await deps.getItem<Stored<InvitationPointer>>(key.PK, key.SK);
        const existing = getData(existingItem);
        if (existing && (!Number.isInteger(existing.version) || existing.version < 1)) {
          return { kind: "skip" as const, guest, reason: "INVITATION_RECORD_INVALID" };
        }
        if (existing?.status === "active" && existing.expiresAt > nowSeconds && !reissue) {
          return { kind: "skip" as const, guest, reason: "ALREADY_ISSUED" };
        }
        const secret = createToken();
        const hash = tokenHash(secret);
        const version = (existing?.version ?? 0) + 1;
        const createdAt = existing?.createdAt ?? nowDate.toISOString();
        const pointer: InvitationPointer = {
          eventId,
          guestId: guest.id,
          tokenHash: hash,
          status: "active",
          createdAt,
          updatedAt: nowDate.toISOString(),
          expiresAt: expirySeconds,
          version,
        };
        const lookupRecord: LookupTokenRecord = {
          eventId,
          guestId: guest.id,
          status: "active",
          pointerVersion: version,
          createdAt: nowDate.toISOString(),
          expiresAt: expirySeconds,
        };
        const pointerCondition: AwsGuestLookupPointerCondition = existing
          ? { kind: "version", expected: existing.version }
          : { kind: "absent" };
        const saved = await deps.createInvitation(
          {
            PK: `LOOKUP#${hash}`,
            SK: "RECORD",
            entityType: "GUEST_LOOKUP_TOKEN",
            data: lookupRecord,
            expiresAt: expirySeconds,
          },
          {
            ...key,
            entityType: "GUEST_LOOKUP",
            data: pointer,
          },
          pointerCondition,
        );
        if (!saved) return { kind: "skip" as const, guest, reason: "INVITATION_CHANGED_CONCURRENTLY" };
        return {
          kind: "issued" as const,
          guest,
          guestLinkPath: `/#/find?token=${encodeURIComponent(secret)}`,
        };
      }));
      for (const result of results) {
        if (result.kind === "issued") {
          invitations.push({
            guestId: result.guest.id,
            guestName: result.guest.fullName,
            guestLinkPath: result.guestLinkPath,
            expiresAt: expiryIso,
          });
        } else {
          skipped.push({
            guestId: result.guest.id,
            guestName: result.guest.fullName,
            reason: result.reason,
          });
        }
      }
    }

    return context.json({
      issuedCount: invitations.length,
      skippedCount: skipped.length,
      invitations,
      skipped,
      expiresAt: expiryIso,
      qrInstructions: "Encode each guestLinkPath as a QR code locally in the web app. Treat the path as a bearer credential and share it only with that invitation holder.",
    }, invitations.length > 0 ? 201 : 200);
  });

  api.delete("/events/:eventId/guests/:guestId/guest-invitation", async (context) => {
    const eventId = context.req.param("eventId");
    const guestId = context.req.param("guestId");
    if (!isUuid(eventId) || !isUuid(guestId)) return errorResponse(context, 400, "VALIDATION_ERROR", "The event and guest IDs must be UUIDs.");
    const auth = await authorizeOwner(context, eventId, deps);
    if (isResponse(auth)) return auth;
    const key = pointerKey(eventId, guestId);
    const item = await deps.getItem<Stored<InvitationPointer>>(key.PK, key.SK);
    const existing = getData(item);
    if (!existing || existing.eventId !== eventId || existing.guestId !== guestId) {
      return errorResponse(context, 404, "NOT_FOUND", "The guest invitation was not found.");
    }
    if (existing.status === "revoked") return context.json({ guestId, status: "revoked", idempotent: true });
    const revokedAt = now().toISOString();
    const revoked: InvitationPointer = {
      ...existing,
      status: "revoked",
      updatedAt: revokedAt,
      version: existing.version + 1,
    };
    const saved = await deps.putVersionedItem({
      ...key,
      entityType: "GUEST_LOOKUP",
      data: revoked,
    }, { kind: "version", expected: existing.version });
    if (!saved) return errorResponse(context, 409, "INVITATION_UPDATE_CONFLICT", "The guest invitation changed while it was being revoked. Reload and retry.");
    return context.json({ guestId, status: "revoked", revokedAt });
  });

  api.get("/events/:eventId/guest-lookup/settings", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorizeOwner(context, eventId, deps);
    if (isResponse(auth)) return auth;
    const key = settingsKey(eventId);
    const item = await deps.getItem<Stored<LookupSettings>>(key.PK, key.SK);
    const settings = lookupSettings(item?.data);
    return context.json({ settings: settings ?? { showTableCompanions: false, version: 0 } });
  });

  api.put("/events/:eventId/guest-lookup/settings", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorizeOwner(context, eventId, deps);
    if (isResponse(auth)) return auth;
    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !onlyKeys(body, ["showTableCompanions"]) || typeof body.showTableCompanions !== "boolean") {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Provide showTableCompanions as a boolean.");
    }
    const key = settingsKey(eventId);
    const existingItem = await deps.getItem<Stored<LookupSettings>>(key.PK, key.SK);
    const existing = lookupSettings(existingItem?.data);
    if (existingItem && !existing) return errorResponse(context, 409, "LOOKUP_SETTINGS_INVALID", "Guest lookup settings are invalid. Contact the event owner.");
    const updatedAt = now().toISOString();
    const settings: LookupSettings = {
      showTableCompanions: body.showTableCompanions,
      version: (existing?.version ?? 0) + 1,
      updatedAt,
      updatedByCognitoSub: auth.principal.sub,
    };
    const saved = await deps.putVersionedItem({
      ...key,
      entityType: "GUEST_LOOKUP_SETTINGS",
      data: settings,
    }, existing ? { kind: "version", expected: existing.version } : { kind: "absent" });
    if (!saved) return errorResponse(context, 409, "LOOKUP_SETTINGS_CONFLICT", "Guest lookup settings changed while this update was being saved. Reload and retry.");
    return context.json({ settings });
  });

  const resolvePublic = (context: Context<AppEnv>, token: unknown) => resolveGuestInvitation(context, token, deps, now);

  api.post("/guest-lookup", async (context) => {
    const body: unknown = await context.req.json().catch(() => null);
    if (!isRecord(body) || !onlyKeys(body, ["lookupToken"])) return publicNotFound(context);
    return resolvePublic(context, body.lookupToken);
  });


}
