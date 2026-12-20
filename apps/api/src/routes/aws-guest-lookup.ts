import { createHash, randomBytes, randomUUID } from "node:crypto";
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
type InvitationPointer = {
  eventId: string;
  guestId: string;
  tokenHash: string;
  status: "active" | "revoked";
  createdAt: string;
  updatedAt: string;
  expiresAt: number;
  version: number;
};
type LookupTokenRecord = {
  eventId: string;
  guestId: string;
  status: "active";
  pointerVersion: number;
  createdAt: string;
  expiresAt: number;
};
type LookupSettings = {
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
          guestLinkPath: `/guest?token=${encodeURIComponent(secret)}`,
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
}
