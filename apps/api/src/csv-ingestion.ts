import { createHash } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

type JsonRecord = Record<string, unknown>;
type S3ObjectCreatedEvent = {
  Records?: Array<{
    eventName?: string;
    s3?: {
      bucket?: { name?: string };
      object?: { key?: string; versionId?: string };
    };
  }>;
};

type ImportRecord = {
  id: string;
  eventId: string;
  status: string;
  fileName: string;
  uploadKey: string;
  resultKey: string;
  declaredSizeBytes: number;
  uploadExpiresAt: string;
  headers?: string[];
  columnMapping?: Array<string | null>;
  skipDuplicates: boolean;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
};

type Guest = {
  id: string;
  eventId: string;
  fullName: string;
  ageGroup: "child" | "adult" | "elderly";
  familyGroupId: string;
  relationshipToCouple: string;
  relationshipToGuests: Array<{ guestId: string; relationship: string }>;
  dietaryPreference: "vegetarian" | "non_vegetarian" | "jain" | "vegan";
  accessibility?: {
    mobilityAssistance?: boolean;
    wheelchairAccess?: boolean;
    notes?: string;
  };
  preferredCompanionIds?: string[];
  mustNotSitWithGuestIds?: string[];
  guardianGuestId?: string;
  isVip?: boolean;
  notes?: string;
  status: "active" | "cancelled";
  createdAt: string;
  updatedAt: string;
};

type RowStatus = "imported" | "skipped_duplicate" | "error";
type RowReport = {
  rowNumber: number;
  status: RowStatus;
  errors: string[];
  warnings: string[];
  duplicateOf?: { kind: "existing_guest" } | { kind: "row"; rowNumber: number };
};
type RowCandidate = {
  rowNumber: number;
  guest?: Guest;
  errors: string[];
  warnings: string[];
  duplicateOf?: { kind: "existing_guest" } | { kind: "row"; rowNumber: number };
  relationshipReferences: Array<{ fullName: string; relationship: string }>;
};
type ImportResult = {
  schemaVersion: "1.0";
  importId: string;
  eventId: string;
  status: "completed" | "completed_with_issues";
  counts: {
    totalRows: number;
    imported: number;
    skippedDuplicates: number;
    invalid: number;
    warnings: number;
  };
  rows: RowReport[];
  processedAt: string;
};

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_IMPORT_ROWS = 2000;
const MAX_IMPORT_COLUMNS = 64;
const PROCESSING_LEASE_MS = 3 * 60 * 1000;
const WRITE_CONCURRENCY = 20;

const REGION = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "ap-south-1";
const TABLE_NAME = process.env.SHAADISE_TABLE_NAME ?? "";
const BUCKET_NAME = process.env.SHAADISE_BUCKET_NAME ?? "";
const documentClient = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: REGION }),
  { marshallOptions: { removeUndefinedValues: true } },
);
const s3 = new S3Client({ region: REGION });

const FIELD_ALIASES: Record<string, string[]> = {
  fullName: ["full name", "name", "guest name", "guest", "fullname"],
  ageGroup: ["age group", "agegroup", "age category", "age band"],
  familyGroupId: ["family group", "family", "family group id", "familygroupid", "household", "party", "group"],
  relationshipToCouple: ["relationship to couple", "relationship", "relation", "relationshiptocouple", "connection"],
  relationshipToGuests: ["relationship to guests", "guest relationships", "relationships to guests", "related guests"],
  dietaryPreference: ["dietary preference", "diet", "dietary", "food", "meal", "food preference", "dietarypreference"],
  mobilityAssistance: ["mobility assistance", "mobility", "mobilityassistance"],
  wheelchairAccess: ["wheelchair access", "wheelchair", "wheelchairaccess"],
  accessibilityNotes: ["accessibility notes", "accessibility", "mobility notes"],
  isVip: ["vip", "is vip", "isvip", "special placement"],
  notes: ["notes", "organiser notes", "organizer notes", "comments"],
  status: ["status", "rsvp status"],
  gender: ["gender", "sex"],
};

const REQUIRED_FIELDS = [
  "fullName",
  "ageGroup",
  "familyGroupId",
  "relationshipToCouple",
  "dietaryPreference",
] as const;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normaliseHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ");
}

export function normaliseGuestValue(value: string): string {
  // Keep Unicode letters and combining marks so Indian-language names do not
  // collapse to an empty key during duplicate detection or relationship lookup.
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

function clean(value: string | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

function isNumericAgeHeader(value: string): boolean {
  return ["age", "age years", "age in years", "years"].includes(normaliseHeader(value));
}

function autoMapColumns(headers: string[]): Array<string | null> {
  const used = new Set<string>();
  return headers.map((header) => {
    const key = normaliseHeader(header);
    if (isNumericAgeHeader(header)) return null;
    const field = Object.entries(FIELD_ALIASES).find(
      ([name, aliases]) => !used.has(name) && aliases.includes(key),
    )?.[0];
    if (!field) return null;
    used.add(field);
    return field;
  });
}

/** RFC-4180-style CSV reader supporting quoted commas, escaped quotes and newlines. */
export function parseGuestCsv(source: string): string[][] {
  const input = source.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let afterQuote = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];

    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote && character !== "," && character !== "\n" && character !== "\r" && character !== " " && character !== "\t") {
      throw new Error("MALFORMED_CSV");
    }
    if (afterQuote && (character === " " || character === "\t")) continue;

    if (character === "," ) {
      row.push(field);
      field = "";
      afterQuote = false;
      continue;
    }
    if (character === "\n" || character === "\r") {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      afterQuote = false;
      continue;
    }
    if (character === '"') {
      if (field.length !== 0) throw new Error("MALFORMED_CSV");
      quoted = true;
      afterQuote = false;
      continue;
    }
    field += character;
    afterQuote = false;
  }

  if (quoted) throw new Error("MALFORMED_CSV");
  if (field.length > 0 || row.length > 0 || afterQuote) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseAgeGroup(raw: string): Guest["ageGroup"] | string {
  const value = normaliseGuestValue(raw);
  if (/^\d+(\s\d+)?$/.test(value)) {
    return "Numeric ages are not imported. Use child, adult or elderly.";
  }
  if (["child", "children", "kid", "kids", "minor", "infant", "toddler"].includes(value)) return "child";
  if (["adult", "adults", "grown up"].includes(value)) return "adult";
  if (["elderly", "elder", "senior", "senior citizen", "older adult"].includes(value)) return "elderly";
  return value ? "Age group must be child, adult or elderly." : "Age group is required.";
}

function parseDiet(raw: string): Guest["dietaryPreference"] | string {
  const value = normaliseGuestValue(raw);
  if (["vegetarian", "veg", "v"].includes(value)) return "vegetarian";
  if (["non vegetarian", "non veg", "nonveg", "nonvegetarian", "nv"].includes(value)) return "non_vegetarian";
  if (value === "jain") return "jain";
  if (value === "vegan") return "vegan";
  return value ? "Dietary preference must be vegetarian, non-vegetarian, jain or vegan." : "Dietary preference is required.";
}

function parseBoolean(raw: string, label: string): boolean | string {
  const value = normaliseGuestValue(raw);
  if (["", "no", "n", "false", "0", "none"].includes(value)) return false;
  if (["yes", "y", "true", "1", "required"].includes(value)) return true;
  return label + " must be yes or no.";
}

function parseStatus(raw: string): Guest["status"] | string {
  const value = normaliseGuestValue(raw);
  if (["", "active", "confirmed", "attending", "yes"].includes(value)) return "active";
  if (["cancelled", "canceled", "declined", "not attending", "no"].includes(value)) return "cancelled";
  return "Status must be active or cancelled.";
}

function parseRelationshipReferences(raw: string): Array<{ fullName: string; relationship: string }> | string {
  const value = raw.trim();
  if (!value) return [];
  let items: unknown[];
  if (value.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (!Array.isArray(parsed)) return "Relationship references must be a JSON array or Name|relationship pairs.";
      items = parsed;
    } catch {
      return "Relationship references contain invalid JSON.";
    }
    const references: Array<{ fullName: string; relationship: string }> = [];
    for (const item of items) {
      if (
        !isRecord(item) ||
        typeof item.fullName !== "string" ||
        typeof item.relationship !== "string" ||
        !item.fullName.trim() ||
        !item.relationship.trim()
      ) return "Each relationship reference needs fullName and relationship.";
      references.push({ fullName: clean(item.fullName), relationship: clean(item.relationship) });
    }
    return references;
  }

  const references: Array<{ fullName: string; relationship: string }> = [];
  for (const pair of value.split(";")) {
    const delimiter = pair.lastIndexOf("|");
    if (delimiter < 1 || delimiter === pair.length - 1) {
      return "Use Name|relationship pairs separated by semicolons for guest relationships.";
    }
    references.push({
      fullName: clean(pair.slice(0, delimiter)),
      relationship: clean(pair.slice(delimiter + 1)),
    });
  }
  return references;
}

function deterministicGuestId(eventId: string, importId: string, rowNumber: number): string {
  const bytes = createHash("sha256")
    .update(eventId + ":" + importId + ":" + rowNumber)
    .digest()
    .subarray(0, 16);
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

function buildCandidates(
  rows: string[][],
  headers: string[],
  mapping: Array<string | null>,
  existingGuests: Guest[],
  options: { eventId: string; importId: string; skipDuplicates: boolean; now: string },
): RowCandidate[] {
  const column = (field: string) => mapping.indexOf(field);
  const seen = new Map<string, { kind: "existing_guest" } | { kind: "row"; rowNumber: number }>();

  for (const guest of existingGuests) {
    const key = normaliseGuestValue(guest.fullName) + "|" + normaliseGuestValue(guest.familyGroupId);
    if (!seen.has(key)) seen.set(key, { kind: "existing_guest" });
  }

  const candidates: RowCandidate[] = rows.map((cells, index) => {
    const rowNumber = index + 2;
    const errors: string[] = [];
    const warnings: string[] = [];
    if (cells.every((cell) => cell.trim().length === 0)) {
      return {
        rowNumber,
        errors: ["This row is empty."],
        warnings,
        relationshipReferences: [],
      };
    }
    const get = (field: string) => {
      const position = column(field);
      return position < 0 ? "" : clean(cells[position]);
    };

    if (cells.length > headers.length) {
      errors.push("This row has more values than the header row.");
    }

    const fullName = get("fullName");
    if (!fullName) errors.push("Full name is required.");
    else if (fullName.length > 160) errors.push("Full name is longer than 160 characters.");

    const ageGroup = parseAgeGroup(get("ageGroup"));
    if (!["child", "adult", "elderly"].includes(String(ageGroup))) errors.push(String(ageGroup));

    const familyGroupId = get("familyGroupId");
    if (!familyGroupId) errors.push("Family group is required.");
    else if (familyGroupId.length > 100) errors.push("Family group is longer than 100 characters.");

    const relationshipToCouple = get("relationshipToCouple");
    if (!relationshipToCouple) errors.push("Relationship to couple is required.");
    else if (relationshipToCouple.length > 100) errors.push("Relationship to couple is longer than 100 characters.");

    const dietaryPreference = parseDiet(get("dietaryPreference"));
    if (!["vegetarian", "non_vegetarian", "jain", "vegan"].includes(String(dietaryPreference))) {
      errors.push(String(dietaryPreference));
    }

    const mobilityAssistance = parseBoolean(get("mobilityAssistance"), "Mobility assistance");
    const wheelchairAccess = parseBoolean(get("wheelchairAccess"), "Wheelchair access");
    const isVip = parseBoolean(get("isVip"), "VIP");
    for (const value of [mobilityAssistance, wheelchairAccess, isVip]) {
      if (typeof value === "string") errors.push(value);
    }

    const accessibilityNotes = get("accessibilityNotes");
    if (accessibilityNotes.length > 500) errors.push("Accessibility notes are longer than 500 characters.");
    const notes = get("notes");
    if (notes.length > 1000) errors.push("Notes are longer than 1000 characters.");

    const statusRaw = get("status");
    const status = parseStatus(statusRaw);
    if (status !== "active" && status !== "cancelled") {
      errors.push(status);
    }

    if (get("gender")) {
      warnings.push("Gender is not part of the canonical Guest schema and was not imported.");
    }

    const relationshipReferences = parseRelationshipReferences(get("relationshipToGuests"));
    if (typeof relationshipReferences === "string") errors.push(relationshipReferences);

    const row: RowCandidate = {
      rowNumber,
      errors,
      warnings,
      relationshipReferences: typeof relationshipReferences === "string" ? [] : relationshipReferences,
    };

    if (errors.length > 0) return row;

    const guestId = deterministicGuestId(options.eventId, options.importId, rowNumber);
    const accessibility =
      mobilityAssistance === true || wheelchairAccess === true || accessibilityNotes
        ? {
            mobilityAssistance: mobilityAssistance === true,
            wheelchairAccess: wheelchairAccess === true,
            ...(accessibilityNotes ? { notes: accessibilityNotes } : {}),
          }
        : undefined;

    row.guest = {
      id: guestId,
      eventId: options.eventId,
      fullName,
      ageGroup: ageGroup as Guest["ageGroup"],
      familyGroupId,
      relationshipToCouple,
      relationshipToGuests: [],
      dietaryPreference: dietaryPreference as Guest["dietaryPreference"],
      ...(accessibility ? { accessibility } : {}),
      ...(isVip === true ? { isVip: true } : {}),
      ...(notes ? { notes } : {}),
      status: status as Guest["status"],
      createdAt: options.now,
      updatedAt: options.now,
    };

    if (fullName && familyGroupId) {
      const duplicateKey = normaliseGuestValue(fullName) + "|" + normaliseGuestValue(familyGroupId);
      const duplicate = seen.get(duplicateKey);
      if (duplicate) {
        row.duplicateOf = duplicate;
        row.warnings.push("Possible duplicate guest; review this row before importing.");
      } else {
        seen.set(duplicateKey, { kind: "row", rowNumber });
      }
    }
    return row;
  });

  const existingByName = new Map<string, Guest[]>();
  for (const guest of existingGuests) {
    const key = normaliseGuestValue(guest.fullName);
    existingByName.set(key, [...(existingByName.get(key) ?? []), guest]);
  }
  const incomingByName = new Map<string, Guest[]>();
  for (const candidate of candidates) {
    if (!candidate.guest) continue;
    const key = normaliseGuestValue(candidate.guest.fullName);
    incomingByName.set(key, [...(incomingByName.get(key) ?? []), candidate.guest]);
  }

  for (const candidate of candidates) {
    if (!candidate.guest || candidate.relationshipReferences.length === 0) continue;
    const relationships: Guest["relationshipToGuests"] = [];
    const used = new Set<string>();

    for (const reference of candidate.relationshipReferences) {
      if (reference.relationship.length > 80) {
        candidate.errors.push("A guest relationship label is longer than 80 characters.");
        continue;
      }
      const key = normaliseGuestValue(reference.fullName);
      const existingMatches = existingByName.get(key) ?? [];
      const incomingMatches = (incomingByName.get(key) ?? []).filter((guest) => guest.id !== candidate.guest?.id);
      const possibleMatches = [...existingMatches, ...incomingMatches];

      if (reference.fullName.length === 0 || possibleMatches.length === 0) {
        candidate.errors.push("A related guest could not be found in this event or CSV.");
        continue;
      }
      if (possibleMatches.length > 1) {
        candidate.errors.push("A related guest name matches multiple people; use a unique full name.");
        continue;
      }

      const target = possibleMatches[0];
      if (target.id === candidate.guest.id || used.has(target.id)) {
        candidate.errors.push("A guest relationship cannot refer to itself or repeat the same guest.");
        continue;
      }
      used.add(target.id);
      relationships.push({ guestId: target.id, relationship: reference.relationship });
    }

    if (candidate.errors.length === 0) candidate.guest.relationshipToGuests = relationships;
  }

  // A row may itself be invalid because one of its relationships is missing or
  // ambiguous. Do not let another row keep a reference to that guest: the
  // target will not be persisted. Propagate this invalidity through relationship
  // chains until all remaining references point to existing or importable guests.
  const candidateByGuestId = new Map<string, RowCandidate>();
  for (const candidate of candidates) {
    if (candidate.guest) candidateByGuestId.set(candidate.guest.id, candidate);
  }

  let invalidated = true;
  while (invalidated) {
    invalidated = false;
    for (const candidate of candidates) {
      if (!candidate.guest || candidate.errors.length > 0) continue;
      const invalidTarget = candidate.guest.relationshipToGuests.some((relationship) => {
        const target = candidateByGuestId.get(relationship.guestId);
        return target !== undefined && target.errors.length > 0;
      });
      if (invalidTarget) {
        candidate.errors.push("A related guest row has errors and will not be imported.");
        invalidated = true;
      }
    }
  }

  return candidates;
}

function buildRowReports(candidates: RowCandidate[], skipDuplicates: boolean): {
  reports: RowReport[];
  importable: RowCandidate[];
  counts: ImportResult["counts"];
} {
  const reports: RowReport[] = [];
  const importable: RowCandidate[] = [];
  let skippedDuplicates = 0;
  let invalid = 0;
  let warningCount = 0;

  for (const candidate of candidates) {
    warningCount += candidate.warnings.length;
    if (candidate.errors.length > 0 || !candidate.guest) {
      invalid += 1;
      reports.push({
        rowNumber: candidate.rowNumber,
        status: "error",
        errors: candidate.errors,
        warnings: candidate.warnings,
        ...(candidate.duplicateOf ? { duplicateOf: candidate.duplicateOf } : {}),
      });
      continue;
    }

    if (candidate.duplicateOf && skipDuplicates) {
      skippedDuplicates += 1;
      reports.push({
        rowNumber: candidate.rowNumber,
        status: "skipped_duplicate",
        errors: [],
        warnings: candidate.warnings,
        duplicateOf: candidate.duplicateOf,
      });
      continue;
    }

    importable.push(candidate);
    reports.push({
      rowNumber: candidate.rowNumber,
      status: "imported",
      errors: [],
      warnings: candidate.warnings,
      ...(candidate.duplicateOf ? { duplicateOf: candidate.duplicateOf } : {}),
    });
  }

  return {
    reports,
    importable,
    counts: {
      totalRows: candidates.length,
      imported: importable.length,
      skippedDuplicates,
      invalid,
      warnings: warningCount,
    },
  };
}

async function listExistingGuests(eventId: string): Promise<Guest[]> {
  const guests: Guest[] = [];
  let cursor: Record<string, unknown> | undefined;

  do {
    const response = await documentClient.send(new QueryCommand({
      TableName: requireTable(),
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
      ExpressionAttributeValues: {
        ":pk": "EVENT#" + eventId,
        ":prefix": "GUEST#",
      },
      Limit: 100,
      ConsistentRead: true,
      ...(cursor ? { ExclusiveStartKey: cursor } : {}),
    }));

    for (const item of response.Items ?? []) {
      if (isRecord(item) && isRecord(item.data) && item.data.eventId === eventId) {
        guests.push(item.data as unknown as Guest);
      }
    }
    cursor = response.LastEvaluatedKey;
  } while (cursor);

  return guests;
}

function requireTable(): string {
  if (!TABLE_NAME) throw new Error("TABLE_NOT_CONFIGURED");
  return TABLE_NAME;
}

function requireBucket(): string {
  if (!BUCKET_NAME) throw new Error("BUCKET_NOT_CONFIGURED");
  return BUCKET_NAME;
}

function isConditionalCheckFailure(error: unknown): boolean {
  return error instanceof Error && error.name === "ConditionalCheckFailedException";
}

async function persistGuest(eventId: string, importId: string, candidate: RowCandidate): Promise<boolean> {
  const guest = candidate.guest;
  if (!guest) return false;
  const item = {
    PK: "EVENT#" + eventId,
    SK: "GUEST#" + guest.id,
    entityType: "GUEST",
    importId,
    sourceRowNumber: candidate.rowNumber,
    data: guest,
  };

  try {
    await documentClient.send(new PutCommand({
      TableName: requireTable(),
      Item: item,
      ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
    }));
    return true;
  } catch (error) {
    if (!isConditionalCheckFailure(error)) throw error;

    const existing = await documentClient.send(new GetCommand({
      TableName: requireTable(),
      Key: { PK: item.PK, SK: item.SK },
      ConsistentRead: true,
    }));
    const existingData = existing.Item?.data;
    // A retried S3 notification reuses deterministic guest IDs. Treat an
    // already-written matching row as success rather than making duplicates.
    if (
      isRecord(existingData) &&
      existingData.id === guest.id &&
      existingData.eventId === eventId &&
      existingData.fullName === guest.fullName &&
      existingData.familyGroupId === guest.familyGroupId
    ) return true;
    return false;
  }
}

async function claimImport(
  eventId: string,
  importId: string,
  leaseUntil: string,
  timestamp: string,
): Promise<boolean> {
  try {
    await documentClient.send(new UpdateCommand({
      TableName: requireTable(),
      Key: {
        PK: "EVENT#" + eventId,
        SK: "IMPORT#" + importId,
      },
      UpdateExpression: [
        "SET #data.#status = :processing",
        "#data.#updatedAt = :now",
        "#data.#processingLeaseExpiresAt = :lease",
        "#data.#attemptCount = if_not_exists(#data.#attemptCount, :zero) + :one",
      ].join(", "),
      ConditionExpression: "attribute_exists(PK) AND (#data.#status = :pending OR (#data.#status = :processing AND #data.#processingLeaseExpiresAt < :now))",
      ExpressionAttributeNames: {
        "#data": "data",
        "#status": "status",
        "#updatedAt": "updatedAt",
        "#processingLeaseExpiresAt": "processingLeaseExpiresAt",
        "#attemptCount": "attemptCount",
      },
      ExpressionAttributeValues: {
        ":processing": "processing",
        ":pending": "pending_upload",
        ":now": timestamp,
        ":lease": leaseUntil,
        ":zero": 0,
        ":one": 1,
      },
    }));
    return true;
  } catch (error) {
    if (isConditionalCheckFailure(error)) return false;
    throw error;
  }
}

async function saveImportResult(
  eventId: string,
  importId: string,
  resultKey: string,
  result: ImportResult,
  objectVersionId?: string,
): Promise<void> {
  await s3.send(new PutObjectCommand({
    Bucket: requireBucket(),
    Key: resultKey,
    Body: JSON.stringify(result),
    ContentType: "application/json",
  }));

  await documentClient.send(new UpdateCommand({
    TableName: requireTable(),
    Key: {
      PK: "EVENT#" + eventId,
      SK: "IMPORT#" + importId,
    },
    UpdateExpression: "SET #data.#status = :status, #data.#updatedAt = :now, #data.#processedAt = :now, #data.#counts = :counts, #data.#resultKey = :resultKey, #data.#objectVersionId = :versionId REMOVE #data.#processingLeaseExpiresAt",
    ExpressionAttributeNames: {
      "#data": "data",
      "#status": "status",
      "#updatedAt": "updatedAt",
      "#processedAt": "processedAt",
      "#counts": "counts",
      "#resultKey": "resultKey",
      "#objectVersionId": "objectVersionId",
      "#processingLeaseExpiresAt": "processingLeaseExpiresAt",
    },
    ExpressionAttributeValues: {
      ":status": result.counts.invalid > 0 || result.counts.skippedDuplicates > 0
        ? "completed_with_issues"
        : "completed",
      ":now": result.processedAt,
      ":counts": result.counts,
      ":resultKey": resultKey,
      ":versionId": objectVersionId ?? null,
    },
  }));
}

async function markImportFailed(
  eventId: string,
  importId: string,
  code: string,
  message: string,
  resultKey?: string,
): Promise<void> {
  const timestamp = new Date().toISOString();
  const errorRecord = { code, message };
  if (resultKey) {
    await s3.send(new PutObjectCommand({
      Bucket: requireBucket(),
      Key: resultKey,
      Body: JSON.stringify({
        schemaVersion: "1.0",
        importId,
        eventId,
        status: "failed",
        error: errorRecord,
        rows: [],
        processedAt: timestamp,
      }),
      ContentType: "application/json",
    })).catch(() => undefined);
  }

  await documentClient.send(new UpdateCommand({
    TableName: requireTable(),
    Key: { PK: "EVENT#" + eventId, SK: "IMPORT#" + importId },
    UpdateExpression: "SET #data.#status = :failed, #data.#updatedAt = :now, #data.#processedAt = :now, #data.#error = :error REMOVE #data.#processingLeaseExpiresAt",
    ConditionExpression: "attribute_exists(PK)",
    ExpressionAttributeNames: {
      "#data": "data",
      "#status": "status",
      "#updatedAt": "updatedAt",
      "#processedAt": "processedAt",
      "#error": "error",
      "#processingLeaseExpiresAt": "processingLeaseExpiresAt",
    },
    ExpressionAttributeValues: {
      ":failed": "failed",
      ":now": timestamp,
      ":error": errorRecord,
    },
  }));
}

async function processCsvObject(
  eventId: string,
  importId: string,
  uploadKey: string,
  objectVersionId?: string,
): Promise<void> {
  const importResponse = await documentClient.send(new GetCommand({
    TableName: requireTable(),
    Key: { PK: "EVENT#" + eventId, SK: "IMPORT#" + importId },
    ConsistentRead: true,
  }));
  const item = importResponse.Item;
  const record = isRecord(item) && isRecord(item.data) ? item.data as unknown as ImportRecord : null;

  if (
    !record ||
    record.id !== importId ||
    record.eventId !== eventId ||
    record.uploadKey !== uploadKey ||
    typeof record.resultKey !== "string"
  ) {
    console.warn(JSON.stringify({
      level: "warn",
      event: "guest_import_record_not_found",
      eventId,
      importId,
    }));
    return;
  }

  const eventResponse = await documentClient.send(new GetCommand({
    TableName: requireTable(),
    Key: { PK: "EVENT#" + eventId, SK: "META" },
    ConsistentRead: true,
  }));
  const eventMetadata = eventResponse.Item;
  if (
    !isRecord(eventMetadata) ||
    eventMetadata.id !== eventId ||
    eventMetadata.status === "archived"
  ) {
    await markImportFailed(
      eventId,
      importId,
      "EVENT_UNAVAILABLE",
      "The wedding event is unavailable for guest imports.",
      record.resultKey,
    );
    return;
  }

  const timestamp = new Date().toISOString();
  const leaseUntil = new Date(Date.now() + PROCESSING_LEASE_MS).toISOString();
  const claimed = await claimImport(eventId, importId, leaseUntil, timestamp);
  if (!claimed) {
    console.info(JSON.stringify({
      level: "info",
      event: "guest_import_duplicate_delivery_ignored",
      eventId,
      importId,
      status: record.status,
    }));
    return;
  }

  try {
    const object = await s3.send(new GetObjectCommand({
      Bucket: requireBucket(),
      Key: uploadKey,
      ...(objectVersionId ? { VersionId: objectVersionId } : {}),
    }));

    if (!object.Body) throw new Error("EMPTY_UPLOAD");
    if (typeof object.ContentLength !== "number" || object.ContentLength !== record.declaredSizeBytes) {
      throw new Error("UPLOAD_SIZE_MISMATCH");
    }
    if (object.ContentLength > MAX_IMPORT_BYTES) throw new Error("IMPORT_TOO_LARGE");
    if (object.ContentType !== "text/csv") throw new Error("INVALID_CONTENT_TYPE");
    const csv = await object.Body.transformToString("utf-8");
    if (Buffer.byteLength(csv, "utf8") > MAX_IMPORT_BYTES) throw new Error("IMPORT_TOO_LARGE");

    const parsed = parseGuestCsv(csv);
    if (parsed.length < 2) throw new Error("CSV_HAS_NO_ROWS");
    const headers = parsed[0].map((header) => header.trim());
    if (headers.length < 1 || headers.length > MAX_IMPORT_COLUMNS) throw new Error("INVALID_HEADERS");
    if (headers.some((header) => !header) || new Set(headers.map(normaliseHeader)).size !== headers.length) {
      throw new Error("INVALID_HEADERS");
    }
    if (record.headers) {
      const declaredHeaders = record.headers.map(normaliseHeader);
      if (
        declaredHeaders.length !== headers.length ||
        declaredHeaders.some((header, index) => header !== normaliseHeader(headers[index]))
      ) throw new Error("CSV_HEADERS_CHANGED");
    }

    const dataRows = parsed.slice(1);
    const rows = dataRows;
    if (dataRows.length > MAX_IMPORT_ROWS) throw new Error("TOO_MANY_ROWS");
    if (rows.length === 0) throw new Error("CSV_HAS_NO_ROWS");

    let mapping = record.columnMapping;
    if (mapping) {
      if (mapping.length !== headers.length) throw new Error("INVALID_COLUMN_MAPPING");
      if (mapping.some((field) => field !== null && typeof field !== "string")) throw new Error("INVALID_COLUMN_MAPPING");
    } else {
      mapping = autoMapColumns(headers);
    }

    for (let index = 0; index < headers.length; index += 1) {
      if (isNumericAgeHeader(headers[index]) && mapping[index] === "ageGroup") {
        throw new Error("NUMERIC_AGE_COLUMN_NOT_ALLOWED");
      }
    }

    const mapped = new Set(mapping.filter((field): field is string => typeof field === "string"));
    const missingFields = REQUIRED_FIELDS.filter((field) => !mapped.has(field));
    if (missingFields.length > 0) throw new Error("REQUIRED_COLUMNS_MISSING");

    const mappedFields = mapping.filter((field): field is string => typeof field === "string");
    if (new Set(mappedFields).size !== mappedFields.length) throw new Error("DUPLICATE_COLUMN_MAPPING");

    const existingGuests = await listExistingGuests(eventId);
    const processingTime = new Date().toISOString();
    const candidates = buildCandidates(rows, headers, mapping, existingGuests, {
      eventId,
      importId,
      skipDuplicates: record.skipDuplicates !== false,
      now: processingTime,
    });

    const built = buildRowReports(candidates, record.skipDuplicates !== false);
    const reports = built.reports;
    const importable = built.importable;

    for (let offset = 0; offset < importable.length; offset += WRITE_CONCURRENCY) {
      const batch = importable.slice(offset, offset + WRITE_CONCURRENCY);
      const results = await Promise.all(batch.map(async (candidate) => {
        try {
          return { candidate, saved: await persistGuest(eventId, importId, candidate) };
        } catch {
          return { candidate, saved: false };
        }
      }));
      for (const result of results) {
        if (!result.saved) {
          const report = reports.find((row) => row.rowNumber === result.candidate.rowNumber);
          if (report) {
            report.status = "error";
            report.errors.push("This row could not be saved. Retry the import or contact the organiser.");
          }
          built.counts.imported -= 1;
          built.counts.invalid += 1;
        }
      }
    }

    const warningCount = reports.reduce((sum, report) => sum + report.warnings.length, 0);
    const result: ImportResult = {
      schemaVersion: "1.0",
      importId,
      eventId,
      status: built.counts.invalid > 0 || built.counts.skippedDuplicates > 0
        ? "completed_with_issues"
        : "completed",
      counts: {
        ...built.counts,
        warnings: warningCount,
      },
      rows: reports,
      processedAt: new Date().toISOString(),
    };

    await saveImportResult(
      eventId,
      importId,
      record.resultKey,
      result,
      objectVersionId,
    );

    console.info(JSON.stringify({
      level: "info",
      event: "guest_import_completed",
      eventId,
      importId,
      status: result.status,
      totalRows: result.counts.totalRows,
      imported: result.counts.imported,
      skippedDuplicates: result.counts.skippedDuplicates,
      invalid: result.counts.invalid,
    }));
  } catch (error) {
    const code = error instanceof Error ? error.message : "IMPORT_FAILED";
    const safeErrors: Record<string, string> = {
      EMPTY_UPLOAD: "The uploaded CSV was empty.",
      IMPORT_TOO_LARGE: "The CSV exceeds the 2 MB import limit.",
      UPLOAD_SIZE_MISMATCH: "The uploaded file size does not match the declared CSV size.",
      INVALID_CONTENT_TYPE: "The uploaded object must have the text/csv content type.",
      CSV_HAS_NO_ROWS: "The CSV must contain a header and at least one guest row.",
      INVALID_HEADERS: "The CSV headers are empty, duplicated or exceed the supported column limit.",
      CSV_HEADERS_CHANGED: "The uploaded CSV headers do not match the headers declared when the import was created.",
      INVALID_COLUMN_MAPPING: "The column mapping does not match the uploaded CSV.",
      NUMERIC_AGE_COLUMN_NOT_ALLOWED: "Numeric age columns cannot be imported. Use an age group instead.",
      REQUIRED_COLUMNS_MISSING: "Map columns for full name, age group, family group, relationship to couple and dietary preference.",
      DUPLICATE_COLUMN_MAPPING: "A CSV column field has been mapped more than once.",
      MALFORMED_CSV: "The CSV quoting or row structure is invalid.",
      EVENT_UNAVAILABLE: "The wedding event is unavailable for guest imports.",
    };
    const message = safeErrors[code] ?? "The CSV could not be processed. Check the file and try again.";
    await markImportFailed(eventId, importId, code, message, record.resultKey);
    console.error(JSON.stringify({
      level: "error",
      event: "guest_import_failed",
      eventId,
      importId,
      errorCode: code,
    }));
  }
}

export async function handler(event: S3ObjectCreatedEvent): Promise<void> {
  const records = event.Records ?? [];
  for (const sourceRecord of records) {
    const bucket = sourceRecord.s3?.bucket?.name;
    const encodedKey = sourceRecord.s3?.object?.key;
    if (!bucket || !encodedKey) continue;
    if (bucket !== BUCKET_NAME) {
      console.warn(JSON.stringify({
        level: "warn",
        event: "guest_import_unexpected_bucket",
      }));
      continue;
    }

    let key: string;
    try {
      key = decodeURIComponent(encodedKey.replace(/\+/g, " "));
    } catch {
      continue;
    }
    const match = /^events\/([0-9a-f-]{36})\/imports\/([0-9a-f-]{36})\/upload\.csv$/i.exec(key);
    if (!match) continue;

    await processCsvObject(match[1], match[2], key, sourceRecord.s3?.object?.versionId);
  }
}
