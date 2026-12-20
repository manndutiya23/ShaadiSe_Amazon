import { createHash, randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import type { AppEnv } from "../app.js";
import type {
  AwsImportDependencies,
  AwsImportRecord,
} from "../aws/aws-import-adapters.js";

type JsonRecord = Record<string, unknown>;
type Principal = { sub: string };
type EventRecord = {
  id: string;
  ownerCognitoSub: string;
  status: "draft" | "active" | "archived";
  venueId: string;
};
type StoredImport = {
  PK: string;
  SK: string;
  entityType: "IMPORT";
  data: AwsImportRecord;
};

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_HEADERS = 64;
const MAPPABLE_FIELDS = new Set([
  "fullName",
  "ageGroup",
  "familyGroupId",
  "relationshipToCouple",
  "relationshipToGuests",
  "dietaryPreference",
  "mobilityAssistance",
  "wheelchairAccess",
  "accessibilityNotes",
  "isVip",
  "notes",
  "status",
  "gender",
]);

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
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

function uuidFromSeed(seed: string): string {
  const bytes = createHash("sha256").update(seed).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

function sanitiseFileName(value: unknown): string | null {
  if (typeof value !== "string" || value.length < 1 || value.length > 255) return null;
  const baseName = value.replace(/\\/g, "/").split("/").pop() ?? "";
  const safe = baseName.replace(/[^a-zA-Z0-9._ ()-]/g, "_").trim();
  if (!safe || !safe.toLowerCase().endsWith(".csv") || safe.length > 128) return null;
  return safe;
}

function validateHeaders(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_HEADERS) return null;
  if (!value.every((header) => typeof header === "string" && header.length <= 100)) return null;
  const headers = value.map((header) => header.trim());
  const normalised = headers.map((header) => header.toLowerCase());
  if (headers.some((header) => !header) || new Set(normalised).size !== normalised.length) return null;
  return headers;
}

function validateColumnMapping(value: unknown, headerCount?: number): Array<string | null> | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_HEADERS) return null;
  if (headerCount !== undefined && value.length !== headerCount) return null;
  const mapping: Array<string | null> = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (entry === null || entry === "") {
      mapping.push(null);
      continue;
    }
    if (typeof entry !== "string" || !MAPPABLE_FIELDS.has(entry) || seen.has(entry)) return null;
    seen.add(entry);
    mapping.push(entry);
  }
  return mapping;
}

async function authorizeOwner(
  context: Context<AppEnv>,
  eventId: string,
  dependencies: AwsImportDependencies,
): Promise<{ principal: Principal; event: EventRecord } | Response> {
  const principal = getPrincipal(context);
  if (!principal) {
    return errorResponse(context, 401, "UNAUTHENTICATED", "Sign in before importing guests.");
  }

  const event = await dependencies.getItem<JsonRecord>("EVENT#" + eventId, "META");
  if (
    !event ||
    event.id !== eventId ||
    typeof event.ownerCognitoSub !== "string" ||
    typeof event.venueId !== "string" ||
    !["draft", "active", "archived"].includes(String(event.status))
  ) {
    return errorResponse(context, 404, "NOT_FOUND", "The requested event was not found.");
  }

  if (event.ownerCognitoSub !== principal.sub) {
    return errorResponse(context, 403, "FORBIDDEN", "Only the event owner can import guests.");
  }

  return {
    principal,
    event: {
      id: eventId,
      ownerCognitoSub: event.ownerCognitoSub,
      venueId: event.venueId,
      status: event.status as EventRecord["status"],
    },
  };
}

function isResponse(value: { principal: Principal; event: EventRecord } | Response): value is Response {
  return value instanceof Response;
}

function importResponse(
  context: Context<AppEnv>,
  record: AwsImportRecord,
  uploadUrl?: string,
) {
  const statusUrl = "/events/" + encodeURIComponent(record.eventId) +
    "/imports/" + encodeURIComponent(record.id);
  return context.json({
    importId: record.id,
    eventId: record.eventId,
    status: record.status,
    fileName: record.fileName,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.counts ? { counts: record.counts } : {}),
    ...(record.error ? { error: record.error } : {}),
    statusUrl,
    ...(uploadUrl ? {
      upload: {
        method: "PUT",
        url: uploadUrl,
        headers: {
          "Content-Type": "text/csv",
          "x-amz-tagging": "shaadise-kind=guest-import-upload",
        },
        expiresAt: record.uploadExpiresAt,
      },
    } : {}),
  }, record.status === "pending_upload" ? 201 : 200);
}

export function registerAwsImportRoutes(
  api: Hono<AppEnv>,
  dependencies: AwsImportDependencies,
): void {
  const now = dependencies.now ?? (() => new Date());
  const newId = dependencies.newId ?? randomUUID;

  api.post("/events/:eventId/imports", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    }

    const authorization = await authorizeOwner(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;
    if (authorization.event.status === "archived") {
      return errorResponse(context, 409, "EVENT_ARCHIVED", "Archived events cannot import guests.");
    }

    const body: unknown = await context.req.json().catch(() => null);
    if (
      !isRecord(body) ||
      Object.keys(body).some((key) => !["fileName", "sizeBytes", "headers", "columnMapping", "skipDuplicates"].includes(key))
    ) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The import request contains unsupported fields.");
    }

    const fileName = sanitiseFileName(body.fileName);
    if (!fileName) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Provide a CSV filename ending in .csv.");
    }
    if (!Number.isInteger(body.sizeBytes) || Number(body.sizeBytes) < 1) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Provide the CSV file size in bytes.");
    }
    if (Number(body.sizeBytes) > MAX_IMPORT_BYTES) {
      return errorResponse(context, 413, "IMPORT_TOO_LARGE", "CSV files must be 2 MB or smaller.");
    }

    const headers = body.headers === undefined ? undefined : validateHeaders(body.headers);
    if (body.headers !== undefined && !headers) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Headers must contain 1 to 64 unique, non-empty column names.");
    }
    const columnMapping = body.columnMapping === undefined
      ? undefined
      : validateColumnMapping(body.columnMapping, headers?.length);
    if (body.columnMapping !== undefined && !columnMapping) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Column mapping must match the supplied headers and use supported guest fields.");
    }
    if (columnMapping && !headers) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Supply the CSV headers when providing a column mapping.");
    }
    if (body.skipDuplicates !== undefined && typeof body.skipDuplicates !== "boolean") {
      return errorResponse(context, 400, "VALIDATION_ERROR", "skipDuplicates must be a boolean.");
    }

    const skipDuplicates = body.skipDuplicates !== false;
    const requestHash = createHash("sha256").update(JSON.stringify({
      fileName,
      sizeBytes: Number(body.sizeBytes),
      headers: headers ?? null,
      columnMapping: columnMapping ?? null,
      skipDuplicates,
    })).digest("hex");

    const idempotencyKey = context.req.header("Idempotency-Key");
    if (idempotencyKey !== undefined && (idempotencyKey.length < 1 || idempotencyKey.length > 128)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Idempotency-Key must contain 1 to 128 characters.");
    }
    const importId = idempotencyKey
      ? uuidFromSeed(eventId + ":guest-import:" + idempotencyKey)
      : newId();
    if (!isUuid(importId)) {
      return errorResponse(context, 503, "IMPORT_ID_GENERATION_FAILED", "The import could not be created. Please retry.");
    }

    const timestamp = now().toISOString();
    const expiresAt = new Date(now().getTime() + dependencies.uploadUrlTtlSeconds * 1000).toISOString();
    const uploadKey = "events/" + eventId + "/imports/" + importId + "/upload.csv";
    const resultKey = "events/" + eventId + "/imports/" + importId + "/result.json";
    const record: AwsImportRecord = {
      id: importId,
      eventId,
      status: "pending_upload",
      fileName,
      contentType: "text/csv",
      declaredSizeBytes: Number(body.sizeBytes),
      uploadKey,
      resultKey,
      uploadExpiresAt: expiresAt,
      ...(headers ? { headers } : {}),
      ...(columnMapping ? { columnMapping } : {}),
      skipDuplicates,
      requestHash,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    const item: StoredImport = {
      PK: "EVENT#" + eventId,
      SK: "IMPORT#" + importId,
      entityType: "IMPORT",
      data: record,
    };

    const existingItem = await dependencies.getItem<StoredImport>(item.PK, item.SK);
    if (existingItem) {
      const existing = isRecord(existingItem.data) ? existingItem.data as AwsImportRecord : null;
      if (!existing || existing.requestHash !== requestHash) {
        return errorResponse(context, 409, "IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different import request.");
      }
      const refreshedExpiry = new Date(now().getTime() + dependencies.uploadUrlTtlSeconds * 1000).toISOString();
      const uploadUrl = existing.status === "pending_upload"
        ? await dependencies.createUploadUrl(existing.uploadKey, existing.declaredSizeBytes)
        : undefined;
      return importResponse(
        context,
        uploadUrl ? { ...existing, uploadExpiresAt: refreshedExpiry } : existing,
        uploadUrl,
      );
    }

    let uploadUrl: string;
    try {
      uploadUrl = await dependencies.createUploadUrl(uploadKey, record.declaredSizeBytes);
    } catch {
      return errorResponse(context, 503, "UPLOAD_URL_UNAVAILABLE", "A secure upload URL could not be created. Please retry.");
    }

    const created = await dependencies.putItem(item as unknown as Record<string, unknown>);
    if (!created) {
      const winnerItem = await dependencies.getItem<StoredImport>(item.PK, item.SK);
      const winner = winnerItem && isRecord(winnerItem.data) ? winnerItem.data as AwsImportRecord : null;
      if (!winner || winner.requestHash !== requestHash) {
        return errorResponse(context, 409, "IMPORT_ID_CONFLICT", "This import ID is already in use.");
      }
      const refreshedExpiry = new Date(now().getTime() + dependencies.uploadUrlTtlSeconds * 1000).toISOString();
      const winnerUrl = winner.status === "pending_upload"
        ? await dependencies.createUploadUrl(winner.uploadKey, winner.declaredSizeBytes)
        : undefined;
      return importResponse(
        context,
        winnerUrl ? { ...winner, uploadExpiresAt: refreshedExpiry } : winner,
        winnerUrl,
      );
    }

    return importResponse(context, record, uploadUrl);
  });

  api.get("/events/:eventId/imports/:importId", async (context) => {
    const eventId = context.req.param("eventId");
    const importId = context.req.param("importId");
    if (!isUuid(eventId) || !isUuid(importId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event and import IDs must be UUIDs.");
    }

    const authorization = await authorizeOwner(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;

    const item = await dependencies.getItem<StoredImport>(
      "EVENT#" + eventId,
      "IMPORT#" + importId,
    );
    const record = item && item.entityType === "IMPORT" && isRecord(item.data)
      ? item.data as AwsImportRecord
      : null;
    if (!record || record.id !== importId || record.eventId !== eventId) {
      return errorResponse(context, 404, "NOT_FOUND", "The requested import was not found.");
    }

    let result: unknown;
    if (record.status === "completed" || record.status === "completed_with_issues" || record.status === "failed") {
      try {
        const serialized = await dependencies.getResult(record.resultKey);
        result = JSON.parse(serialized);
      } catch {
        return errorResponse(context, 503, "IMPORT_RESULT_UNAVAILABLE", "The import result is temporarily unavailable.");
      }
    }

    return context.json({
      importId: record.id,
      eventId: record.eventId,
      status: record.status,
      fileName: record.fileName,
      counts: record.counts ?? null,
      error: record.error ?? null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      ...(result !== undefined ? { result } : {}),
    });
  });
}
