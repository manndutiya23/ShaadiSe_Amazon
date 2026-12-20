import type { Guest } from "../domain/guest";
import type { Venue } from "../domain/venue";

/**
 * Calls to the deployed Node API for one event's guests and venue
 * (docs/API_CONTRACT.md, apps/api/src/routes/aws-event-data.ts, aws-imports.ts).
 * Every call takes the event ID from the shared event context; none picks an event.
 */

export type ApiSend = (path: string, init?: RequestInit) => Promise<Response>;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export function apiErrorMessage(payload: unknown, fallback: string): string {
  if (isRecord(payload) && isRecord(payload.error) && typeof payload.error.message === "string") return payload.error.message;
  return fallback;
}

export async function call<T>(send: ApiSend, path: string, init: RequestInit | undefined, fallback: string): Promise<{ status: number; body: T }> {
  const response = await send(path, {
    ...init,
    headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  });
  const payload: unknown = await response.json().catch(() => null);
  if (response.status === 401) throw new Error("The AWS API did not accept the sign-in. Sign in again.");
  if (!response.ok) {
    const error = new Error(apiErrorMessage(payload, `${fallback} (HTTP ${response.status}).`)) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return { status: response.status, body: payload as T };
}

export const eventPath = (eventId: string) => `/events/${encodeURIComponent(eventId)}`;

// ---- Guests ---------------------------------------------------------------

/** Fields the API accepts on POST/PATCH; id, eventId and timestamps are server-owned. `gender` is not in the schema. */
const GUEST_WRITE_KEYS = [
  "fullName", "ageGroup", "familyGroupId", "relationshipToCouple", "relationshipToGuests", "dietaryPreference",
  "accessibility", "preferredCompanionIds", "mustNotSitWithGuestIds", "guardianGuestId", "isVip", "notes", "status",
] as const satisfies readonly (keyof Guest)[];

function guestBody(guest: Guest): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const key of GUEST_WRITE_KEYS) if (guest[key] !== undefined) body[key] = guest[key];
  return body;
}

export async function listGuests(send: ApiSend, eventId: string): Promise<Guest[]> {
  const guests: Guest[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 100; page++) {
    const query: string = `?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const { body } = await call<{ guests?: Guest[]; nextCursor?: string | null }>(send, `${eventPath(eventId)}/guests${query}`, undefined, "Could not load the guest list");
    guests.push(...(Array.isArray(body?.guests) ? body.guests : []));
    cursor = typeof body?.nextCursor === "string" ? body.nextCursor : null;
    if (!cursor) break;
  }
  return guests;
}

/** The API assigns the new guest's ID; the returned guest replaces the local draft. */
export async function createGuest(send: ApiSend, eventId: string, guest: Guest): Promise<Guest> {
  const { body } = await call<{ guest: Guest }>(send, `${eventPath(eventId)}/guests`, { method: "POST", body: JSON.stringify(guestBody(guest)) }, "Could not add the guest");
  return body.guest;
}

export async function updateGuest(send: ApiSend, eventId: string, guest: Guest): Promise<Guest> {
  const { body } = await call<{ guest: Guest }>(send, `${eventPath(eventId)}/guests/${encodeURIComponent(guest.id)}`, { method: "PATCH", body: JSON.stringify(guestBody(guest)) }, "Could not save the guest");
  return body.guest;
}

export interface ImportCounts {
  totalRows: number;
  imported: number;
  skippedDuplicates: number;
  invalid: number;
  warnings: number;
}

export interface CsvImportInput {
  fileName: string;
  text: string;
  headers: string[];
  columnMapping: Array<string | null>;
  skipDuplicates: boolean;
}

/**
 * Append-only CSV import: reserve an import, PUT the raw bytes to the presigned S3 URL,
 * then poll until the ingestion Lambda reports a result. The file never goes through Node.
 */
export async function importGuestCsv(
  send: ApiSend,
  eventId: string,
  input: CsvImportInput,
  onPhase?: (phase: "reserving" | "uploading" | "processing") => void,
): Promise<{ status: string; counts: ImportCounts | null }> {
  const bytes = new Blob([input.text], { type: "text/csv" });
  onPhase?.("reserving");
  const { body: created } = await call<{
    importId: string;
    statusUrl: string;
    upload?: { method: string; url: string; headers: Record<string, string> };
  }>(send, `${eventPath(eventId)}/imports`, {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ fileName: input.fileName.slice(0, 200), sizeBytes: bytes.size, headers: input.headers, columnMapping: input.columnMapping, skipDuplicates: input.skipDuplicates }),
  }, "Could not start the import");
  if (!created.upload) throw new Error("The API did not return an upload URL for the import.");

  onPhase?.("uploading");
  const put = await fetch(created.upload.url, { method: "PUT", headers: created.upload.headers, body: bytes });
  if (!put.ok) throw new Error(`The CSV upload to S3 failed (HTTP ${put.status}).`);

  onPhase?.("processing");
  const started = Date.now();
  while (Date.now() - started < 120_000) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const { body } = await call<{ status: string; counts?: ImportCounts | null; error?: unknown }>(send, created.statusUrl, undefined, "Could not read the import status");
    if (body.status === "completed" || body.status === "completed_with_issues") return { status: body.status, counts: body.counts ?? null };
    if (body.status === "failed") {
      const reason = isRecord(body.error) && typeof body.error.message === "string" ? body.error.message : "The import failed on the server.";
      throw new Error(reason);
    }
  }
  throw new Error("The import is still processing after two minutes. Reload the guest list later.");
}

// ---- Venue ----------------------------------------------------------------

/** The saved venue, or null when the owner has not saved one for this event yet. */
export async function getVenue(send: ApiSend, eventId: string): Promise<Venue | null> {
  try {
    const { body } = await call<{ venue: Venue }>(send, `${eventPath(eventId)}/venue`, undefined, "Could not load the venue");
    return body.venue;
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}

/** Saves the venue under the event's own venue ID. The API needs the next geometry version: 1 for a new venue. */
export async function putVenue(send: ApiSend, eventId: string, venueId: string, venue: Venue, geometryVersion: number): Promise<Venue> {
  const { id: _id, eventId: _eventId, createdAt: _c, updatedAt: _u, ...rest } = venue;
  const body = { ...rest, id: venueId, eventId, geometryVersion };
  const { body: saved } = await call<{ venue: Venue }>(send, `${eventPath(eventId)}/venue`, { method: "PUT", body: JSON.stringify(body) }, "Could not save the venue");
  return saved.venue;
}
