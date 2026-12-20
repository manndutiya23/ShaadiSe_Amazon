import { randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import type { AppEnv } from "../app.js";
import type { AwsExportDependencies } from "../aws/aws-export-adapters.js";

type Json = Record<string, unknown>;
type Stored<T> = { PK: string; SK: string; entityType: string; data: T; expiresAt?: number };
type Principal = { sub: string };
type Event = { id: string; ownerCognitoSub: string; venueId: string; name?: string; status?: string };
type Authorized = { principal: Principal; event: Event; role: "owner" | "coordinator" };
type Source = "published" | "review" | "draft";
type ExportType = "venue_chart" | "guest_list_alpha" | "guest_list_tablewise";
type ExportFormat = "pdf" | "csv";
type Guest = Json & { id: string; eventId: string; fullName: string; familyGroupId: string; status: "active" | "cancelled" };
type Assignment = { guestId: string; tableId: string; chairId?: string; locked: boolean; source: "optimizer" | "manual" | "imported" };
type Revision = { id: string; eventId: string; revisionNumber: number; status: string; venueGeometryVersion: number; version: number; assignmentCount: number; publishedAt?: string };
type State = { eventId: string; activeDraftRevisionId: string | null; activeDraftRevisionKey: string | null; currentPublishedRevisionId: string | null; currentPublishedRevisionKey: string | null; version: number };
type RecordData = {
  id: string; eventId: string; status: "pending_upload" | "ready";
  exportType: ExportType; format: ExportFormat; fileName: string; contentType: string;
  fileSizeBytes: number; sha256: string; objectKey: string;
  sourceType: Source; sourceRevisionId: string; sourceRevisionNumber: number;
  sourceRevisionVersion: number; sourceStamp: string; fileTag: string;
  createdByCognitoSub: string; createdAt: string; updatedAt: string;
  expiresAt: number; version: number; s3VersionId?: string;
};

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_GUESTS = 2500;
const MAX_ASSIGNMENTS = 2500;
const MAX_EXPORTS = 500;
const RETENTION_SECONDS = 90 * 24 * 60 * 60;
const PENDING_SECONDS = 24 * 60 * 60;

function isRecord(value: unknown): value is Json { return typeof value === "object" && value !== null && !Array.isArray(value); }
function isUuid(value: unknown): value is string { return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function onlyKeys(value: Json, allowed: string[]): boolean { return Object.keys(value).every((key) => allowed.includes(key)); }
function principal(context: Context<AppEnv>): Principal | null {
  const event = context.env?.event as import("../app.js").ApiGatewayEvent | undefined;
  const sub = event?.requestContext?.authorizer?.jwt?.claims?.sub;
  return typeof sub === "string" && sub.length > 0 ? { sub } : null;
}
function fail(context: Context<AppEnv>, status: 400 | 401 | 403 | 404 | 409 | 413 | 422, code: string, message: string) {
  const requestId = context.get("requestId");
  return context.json({ error: { code, message, details: [] }, requestId }, status, { "X-Request-Id": requestId });
}
function isResponse(value: Authorized | Response): value is Response { return value instanceof Response; }
function domain<T>(item: Stored<T> | null): T | null { return item && isRecord(item.data) ? item.data as T : null; }
async function authorize(context: Context<AppEnv>, eventId: string, deps: AwsExportDependencies): Promise<Authorized | Response> {
  const user = principal(context);
  if (!user) return fail(context, 401, "UNAUTHENTICATED", "Sign in before accessing event exports.");
  const event = await deps.getItem<Json>("EVENT#" + eventId, "META");
  if (!event || event.id !== eventId || typeof event.ownerCognitoSub !== "string" || typeof event.venueId !== "string") {
    return fail(context, 404, "NOT_FOUND", "The requested event was not found.");
  }
  const record: Event = {
    id: eventId, ownerCognitoSub: event.ownerCognitoSub, venueId: event.venueId,
    ...(typeof event.name === "string" ? { name: event.name } : {}),
    ...(typeof event.status === "string" ? { status: event.status } : {}),
  };
  if (record.ownerCognitoSub === user.sub) return { principal: user, event: record, role: "owner" };
  const membership = await deps.getItem<Json>("EVENT#" + eventId, "MEMBER#" + user.sub);
  if (membership?.role === "coordinator" && (membership.status === undefined || membership.status === "active")) return { principal: user, event: record, role: "coordinator" };
  return fail(context, 403, "FORBIDDEN", "You do not have access to this event.");
}
async function queryAll<T extends Record<string, unknown>>(deps: AwsExportDependencies, eventId: string, prefix: string, max: number): Promise<T[] | null> {
  const items: T[] = [];
  let cursor: { PK: string; SK: string } | undefined;
  do {
    const page = await deps.queryItems<T>("EVENT#" + eventId, prefix, 100, cursor);
    items.push(...page.items);
    if (items.length > max) return null;
    cursor = page.lastEvaluatedKey;
  } while (cursor);
  return items;
}
function revisionSortKey(revision: Revision): string {
  return "REVISION#" + String(revision.revisionNumber).padStart(6, "0") + "#" + revision.id;
}
function allowedExportType(value: unknown): value is ExportType {
  return value === "venue_chart" || value === "guest_list_alpha" || value === "guest_list_tablewise";
}
function allowedFormat(value: unknown): value is ExportFormat { return value === "pdf" || value === "csv"; }
function contentType(format: ExportFormat): string { return format === "pdf" ? "application/pdf" : "text/csv"; }
function stamp(source: Source, revisionNumber: number): string {
  if (source === "published") return "Published plan · revision " + revisionNumber;
  if (source === "review") return "DRAFT · revision " + revisionNumber + " in review, not published";
  return "DRAFT · revision " + revisionNumber + ", not published";
}
function makeFileName(type: ExportType, source: Source, revisionNumber: number, format: ExportFormat): string {
  const kind = type === "venue_chart" ? "venue-seating-chart" : type === "guest_list_alpha" ? "guest-list-a-z" : "guest-list-by-table";
  const tag = source === "published" ? "published-r" + revisionNumber : "DRAFT-r" + revisionNumber;
  return "shaadise-" + kind + "-" + tag + "." + format;
}
function isAssignment(value: unknown): value is Assignment {
  return isRecord(value) && isUuid(value.guestId) && isUuid(value.tableId) &&
    (value.chairId === undefined || isUuid(value.chairId)) &&
    typeof value.locked === "boolean" && ["optimizer", "manual", "imported"].includes(String(value.source));
}
async function loadSource(
  event: Event, source: Source, requestedId: string | undefined, deps: AwsExportDependencies,
): Promise<{ body: Json; revision: Revision } | { error: "NOT_FOUND" | "CONFLICT" | "TOO_LARGE" | "INVALID" }> {
  const state = domain(await deps.getItem<Stored<State>>("EVENT#" + event.id, "SEATING#STATE"));
  if (!state) return { error: "NOT_FOUND" };
  let revision: Revision | null = null;
  let key: string | null = null;

  if (source === "published") {
    const revisionId = requestedId ?? state.currentPublishedRevisionId ?? undefined;
    if (!revisionId || !isUuid(revisionId)) return { error: "NOT_FOUND" };
    const rows = await queryAll<Stored<Revision>>(deps, event.id, "REVISION#", MAX_EXPORTS);
    if (!rows) return { error: "TOO_LARGE" };
    const found = rows.find((row) => row.entityType === "PLAN_REVISION" && domain(row)?.id === revisionId);
    revision = found ? domain(found) : null;
    key = found?.SK ?? null;
    if (!revision || !["published", "superseded"].includes(revision.status)) return { error: "NOT_FOUND" };
  } else {
    if (!state.activeDraftRevisionId || !state.activeDraftRevisionKey ||
      (requestedId && requestedId !== state.activeDraftRevisionId)) return { error: "NOT_FOUND" };
    const item = await deps.getItem<Stored<Revision>>("EVENT#" + event.id, state.activeDraftRevisionKey);
    revision = domain(item);
    key = item?.SK ?? null;
    if (!revision || revision.id !== state.activeDraftRevisionId ||
      (source === "review" ? revision.status !== "review" : revision.status !== "draft")) return { error: "CONFLICT" };
  }

  if (!revision || !key || revision.eventId !== event.id || !isUuid(revision.id) ||
    !Number.isInteger(revision.revisionNumber) || !Number.isInteger(revision.version) ||
    !Number.isInteger(revision.venueGeometryVersion)) return { error: "INVALID" };

  const prefix = source === "published" ? "ASSIGNMENT#" + revision.id + "#" : "ASSIGNMENT#DRAFT#" + revision.id + "#";
  const [venueItem, assignmentItems, guestItems] = await Promise.all([
    deps.getItem<Stored<Json>>("EVENT#" + event.id, "VENUE#" + event.venueId),
    queryAll<Stored<Assignment>>(deps, event.id, prefix, MAX_ASSIGNMENTS),
    queryAll<Stored<Guest>>(deps, event.id, "GUEST#", MAX_GUESTS),
  ]);
  if (!assignmentItems || !guestItems) return { error: "TOO_LARGE" };
  const venue = domain(venueItem);
  if (!venue || venue.id !== event.venueId || venue.eventId !== event.id ||
    venue.geometryVersion !== revision.venueGeometryVersion ||
    !Array.isArray(venue.tables) || !Array.isArray(venue.objects)) return { error: "CONFLICT" };
  if (revision.assignmentCount !== assignmentItems.length) return { error: "INVALID" };

  const guests = guestItems.map((item) => domain(item)).filter((guest): guest is Guest =>
    guest !== null && guest.id && guest.eventId === event.id && typeof guest.fullName === "string" &&
    ["active", "cancelled"].includes(String(guest.status)));
  const guestsById = new Map(guests.map((guest) => [guest.id, guest]));
  const tablesById = new Map(venue.tables.filter(isRecord).map((table) => [String(table.id), table]));
  const assignments: Assignment[] = [];
  const seen = new Set<string>();
  for (const item of assignmentItems) {
    const assignment = domain(item);
    if (item.entityType !== "SEATING_ASSIGNMENT" || !isAssignment(assignment) ||
      seen.has(assignment.guestId) || !guestsById.has(assignment.guestId)) return { error: "INVALID" };
    if (guestsById.get(assignment.guestId)?.status !== "active") return { error: "INVALID" };
    const table = tablesById.get(assignment.tableId);
    if (!table || !Array.isArray(table.chairs) ||
      (assignment.chairId && !table.chairs.some((chair) => isRecord(chair) && chair.id === assignment.chairId))) return { error: "INVALID" };
    seen.add(assignment.guestId);
    assignments.push(assignment);
  }

  const refreshed = domain(await deps.getItem<Stored<State>>("EVENT#" + event.id, "SEATING#STATE"));
  if (source !== "published" && (refreshed?.activeDraftRevisionId !== revision.id ||
    refreshed.activeDraftRevisionKey !== key || refreshed.version !== state.version)) return { error: "CONFLICT" };

  return {
    revision,
    body: {
      event: { id: event.id, name: event.name ?? "Wedding celebration" },
      sourceType: source,
      sourceStamp: stamp(source, revision.revisionNumber),
      fileTag: source === "published" ? "published-r" + revision.revisionNumber : "DRAFT-r" + revision.revisionNumber,
      revision: {
        id: revision.id, revisionNumber: revision.revisionNumber, status: revision.status,
        version: revision.version, venueGeometryVersion: revision.venueGeometryVersion,
        ...(revision.publishedAt ? { publishedAt: revision.publishedAt } : {}),
      },
      venue,
      guests: guests.filter((guest) => guest.status === "active").map((guest) => ({
        id: guest.id, fullName: guest.fullName, familyGroupId: guest.familyGroupId,
      })),
      assignments,
    },
  };
}

function mapSourceError(context: Context<AppEnv>, code: string) {
  if (code === "TOO_LARGE") return fail(context, 413, "EXPORT_SOURCE_TOO_LARGE", "This event exceeds the supported export size.");
  if (code === "CONFLICT") return fail(context, 409, "EXPORT_SOURCE_CHANGED", "The venue or active draft changed. Refresh the source and try again.");
  if (code === "INVALID") return fail(context, 409, "EXPORT_SOURCE_INVALID", "The selected seating revision contains inconsistent data.");
  return fail(context, 404, "EXPORT_SOURCE_NOT_FOUND", "The requested seating revision is not available for export.");
}

export function registerAwsExportRoutes(api: Hono<AppEnv>, deps: AwsExportDependencies): void {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => randomUUID());

  api.get("/events/:eventId/exports/source", async (c) => {
    const eventId = c.req.param("eventId");
    if (!isUuid(eventId)) return fail(c, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(c, eventId, deps);
    if (isResponse(auth)) return auth;
    const source = c.req.query("source");
    const revisionId = c.req.query("revisionId");
    if (!["published", "review", "draft"].includes(String(source)) || (revisionId !== undefined && !isUuid(revisionId))) {
      return fail(c, 400, "VALIDATION_ERROR", "Choose published, review or draft and optionally provide a revision ID.");
    }
    const loaded = await loadSource(auth.event, source as Source, revisionId, deps);
    if ("error" in loaded) return mapSourceError(c, loaded.error);
    return c.json(loaded.body);
  });

  api.post("/events/:eventId/exports", async (c) => {
    const eventId = c.req.param("eventId");
    if (!isUuid(eventId)) return fail(c, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(c, eventId, deps);
    if (isResponse(auth)) return auth;
    if (auth.event.status === "archived") return fail(c, 409, "EVENT_ARCHIVED", "Archived events cannot create new exports.");
    const body: unknown = await c.req.json().catch(() => null);
    if (!isRecord(body) || !onlyKeys(body, ["sourceType", "revisionId", "revisionVersion", "exportType", "format", "fileSizeBytes", "sha256"]) ||
      !["published", "review", "draft"].includes(String(body.sourceType)) || !isUuid(body.revisionId) ||
      !Number.isInteger(body.revisionVersion) || !allowedExportType(body.exportType) || !allowedFormat(body.format) ||
      (body.exportType === "venue_chart" && body.format !== "pdf") ||
      !Number.isInteger(body.fileSizeBytes) || Number(body.fileSizeBytes) < 1 || Number(body.fileSizeBytes) > MAX_BYTES ||
      typeof body.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.sha256)) {
      return fail(c, 400, "VALIDATION_ERROR", "Provide a valid source revision/version, export type/format, size up to 20 MiB and SHA-256 checksum.");
    }
    const source = body.sourceType as Source;
    const loaded = await loadSource(auth.event, source, body.revisionId as string, deps);
    if ("error" in loaded) return mapSourceError(c, loaded.error);
    if (loaded.revision.version !== body.revisionVersion) return fail(c, 409, "EXPORT_SOURCE_CHANGED", "The seating revision changed after its data was loaded.");
    const id = newId();
    if (!isUuid(id)) throw new Error("Export ID generator returned an invalid UUID.");
    const format = body.format as ExportFormat;
    const type = body.exportType as ExportType;
    const name = makeFileName(type, source, loaded.revision.revisionNumber, format);
    const mime = contentType(format);
    const objectKey = "events/" + eventId + "/exports/" + id + "/" + name;
    const created = now();
    const pendingExpiry = Math.floor(created.getTime() / 1000) + PENDING_SECONDS;
    const record: RecordData = {
      id, eventId, status: "pending_upload", exportType: type, format, fileName: name,
      contentType: mime, fileSizeBytes: Number(body.fileSizeBytes), sha256: body.sha256 as string,
      objectKey, sourceType: source, sourceRevisionId: loaded.revision.id,
      sourceRevisionNumber: loaded.revision.revisionNumber, sourceRevisionVersion: loaded.revision.version,
      sourceStamp: stamp(source, loaded.revision.revisionNumber),
      fileTag: source === "published" ? "published-r" + loaded.revision.revisionNumber : "DRAFT-r" + loaded.revision.revisionNumber,
      createdByCognitoSub: auth.principal.sub, createdAt: created.toISOString(), updatedAt: created.toISOString(),
      expiresAt: pendingExpiry, version: 1,
    };
    const uploadUrl = await deps.createUploadUrl({
      key: objectKey, contentType: mime, contentLength: record.fileSizeBytes,
      sha256: record.sha256, exportId: id, eventId,
    });
    const saved = await deps.putItem({
      PK: "EVENT#" + eventId, SK: "EXPORT#" + id, entityType: "EXPORT", data: record, expiresAt: pendingExpiry,
    }, { kind: "absent" });
    if (!saved) return fail(c, 409, "EXPORT_ID_CONFLICT", "Could not reserve this export ID. Retry.");
    return c.json({
      export: { id, status: record.status, exportType: type, format, fileName: name, sourceStamp: record.sourceStamp,
        fileSizeBytes: record.fileSizeBytes, createdAt: record.createdAt,
        expiresAt: new Date(pendingExpiry * 1000).toISOString() },
      upload: {
        method: "PUT", url: uploadUrl, expiresInSeconds: deps.uploadUrlTtlSeconds,
        headers: {
          "Content-Type": mime,
          "x-amz-checksum-sha256": Buffer.from(record.sha256, "hex").toString("base64"),
          "x-amz-tagging": "shaadise-kind=generated-export",
          "x-amz-meta-sha256": record.sha256, "x-amz-meta-export-id": id, "x-amz-meta-event-id": eventId,
        },
      },
    }, 201);
  });

  api.post("/events/:eventId/exports/:exportId", async (c) => {
    const eventId = c.req.param("eventId");
    const exportId = c.req.param("exportId");
    if (!isUuid(eventId) || !isUuid(exportId)) return fail(c, 400, "VALIDATION_ERROR", "The event ID and export ID must be UUIDs.");
    const auth = await authorize(c, eventId, deps);
    if (isResponse(auth)) return auth;
    const body: unknown = await c.req.json().catch(() => null);
    if (!isRecord(body) || !onlyKeys(body, ["action"]) || body.action !== "complete") {
      return fail(c, 400, "VALIDATION_ERROR", "Use action=complete after uploading the export file.");
    }
    const item = await deps.getItem<Stored<RecordData>>("EVENT#" + eventId, "EXPORT#" + exportId);
    const record = domain(item);
    if (!item || item.entityType !== "EXPORT" || !record || record.id !== exportId || record.eventId !== eventId) {
      return fail(c, 404, "NOT_FOUND", "The requested export was not found.");
    }
    if (record.status === "ready") return c.json({ export: {
      id: record.id, status: record.status, fileName: record.fileName, sourceStamp: record.sourceStamp,
      fileSizeBytes: record.fileSizeBytes, expiresAt: new Date(record.expiresAt * 1000).toISOString(),
    }, idempotent: true });
    if (record.status !== "pending_upload" || record.expiresAt <= Math.floor(now().getTime() / 1000)) {
      return fail(c, 409, "EXPORT_UPLOAD_EXPIRED", "The export upload expired. Generate the export again.");
    }
    const uploaded = await deps.headObject(record.objectKey);
    if (!uploaded) return fail(c, 409, "EXPORT_UPLOAD_MISSING", "The export file has not reached S3 yet.");
    if (uploaded.contentLength !== record.fileSizeBytes || uploaded.contentType !== record.contentType ||
      uploaded.metadata.sha256 !== record.sha256 || uploaded.metadata["export-id"] !== record.id ||
      uploaded.metadata["event-id"] !== eventId ||
      uploaded.checksumSha256 !== Buffer.from(record.sha256, "hex").toString("base64") ||
      !uploaded.versionId) {
      return fail(c, 422, "EXPORT_UPLOAD_MISMATCH", "The stored file does not match the declared size, type or checksum.");
    }
    const timestamp = now();
    const expiresAt = Math.floor(timestamp.getTime() / 1000) + RETENTION_SECONDS;
    const ready: RecordData = { ...record, status: "ready", updatedAt: timestamp.toISOString(), version: record.version + 1,
      expiresAt, ...(uploaded.versionId ? { s3VersionId: uploaded.versionId } : {}) };
    const updated = await deps.putItem({
      PK: "EVENT#" + eventId, SK: "EXPORT#" + exportId, entityType: "EXPORT", data: ready, expiresAt,
    }, { kind: "version", expected: record.version });
    if (!updated) {
      const latest = domain(await deps.getItem<Stored<RecordData>>("EVENT#" + eventId, "EXPORT#" + exportId));
      if (latest?.status === "ready") return c.json({ export: { id: latest.id, status: latest.status, fileName: latest.fileName }, idempotent: true });
      return fail(c, 409, "EXPORT_UPDATE_CONFLICT", "The export changed while completion was being recorded.");
    }
    return c.json({ export: { id, status: ready.status, fileName: ready.fileName, sourceStamp: ready.sourceStamp,
      fileSizeBytes: ready.fileSizeBytes, expiresAt: new Date(expiresAt * 1000).toISOString() } });
  });

  api.get("/events/:eventId/exports", async (c) => {
    const eventId = c.req.param("eventId");
    if (!isUuid(eventId)) return fail(c, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    const auth = await authorize(c, eventId, deps);
    if (isResponse(auth)) return auth;
    const items = await queryAll<Stored<RecordData>>(deps, eventId, "EXPORT#", MAX_EXPORTS);
    if (!items) return fail(c, 413, "EXPORT_HISTORY_TOO_LARGE", "The export history is too large to list.");
    const current = Math.floor(now().getTime() / 1000);
    const exports = items.map((item) => domain(item)).filter((entry): entry is RecordData =>
      entry !== null && entry.eventId === eventId && ["pending_upload", "ready"].includes(entry.status) && entry.expiresAt > current)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((entry) => ({
        id: entry.id, status: entry.status, exportType: entry.exportType, format: entry.format,
        fileName: entry.fileName, fileSizeBytes: entry.fileSizeBytes, sourceStamp: entry.sourceStamp,
        createdAt: entry.createdAt, expiresAt: new Date(entry.expiresAt * 1000).toISOString(),
      }));
    return c.json({ exports, count: exports.length });
  });

  api.get("/events/:eventId/exports/:exportId", async (c) => {
    const eventId = c.req.param("eventId");
    const exportId = c.req.param("exportId");
    if (!isUuid(eventId) || !isUuid(exportId)) return fail(c, 400, "VALIDATION_ERROR", "The event ID and export ID must be UUIDs.");
    const auth = await authorize(c, eventId, deps);
    if (isResponse(auth)) return auth;
    const item = await deps.getItem<Stored<RecordData>>("EVENT#" + eventId, "EXPORT#" + exportId);
    const record = domain(item);
    if (!item || item.entityType !== "EXPORT" || !record || record.id !== exportId || record.eventId !== eventId) {
      return fail(c, 404, "NOT_FOUND", "The requested export was not found.");
    }
    if (record.status !== "ready" || record.expiresAt <= Math.floor(now().getTime() / 1000) || !record.s3VersionId) {
      return fail(c, 409, "EXPORT_NOT_READY", "This export is not ready to download or has expired.");
    }
    const url = await deps.createDownloadUrl(record.objectKey, record.contentType, record.fileName, record.s3VersionId);
    return c.json({
      export: { id: record.id, status: record.status, exportType: record.exportType, format: record.format,
        fileName: record.fileName, fileSizeBytes: record.fileSizeBytes, sourceStamp: record.sourceStamp,
        createdAt: record.createdAt, expiresAt: new Date(record.expiresAt * 1000).toISOString() },
      download: { method: "GET", url, expiresInSeconds: deps.downloadUrlTtlSeconds },
    }, 200, { "Cache-Control": "no-store" });
  });
}
