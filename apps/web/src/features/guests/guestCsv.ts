import { newId } from "../../domain/geometry";
import type { AgeGroup, DietaryPreference, Gender, Guest, GuestStatus } from "../../domain/guest";

/** Import targets a CSV column can be mapped to. */
export const GUEST_FIELDS = [
  { key: "fullName", label: "Full name", required: true, aliases: ["full name", "name", "guest name", "guest", "fullname"] },
  { key: "ageGroup", label: "Age group", required: true, aliases: ["age group", "agegroup", "age category", "age band"] },
  { key: "familyGroupId", label: "Family group", required: true, aliases: ["family group", "family", "family group id", "familygroupid", "household", "party", "group"] },
  { key: "relationshipToCouple", label: "Relationship to couple", required: true, aliases: ["relationship to couple", "relationship", "relation", "relationshiptocouple", "connection"] },
  { key: "dietaryPreference", label: "Dietary preference", required: true, aliases: ["dietary preference", "diet", "dietary", "food", "meal", "food preference", "dietarypreference"] },
  { key: "gender", label: "Gender (proposed)", required: false, aliases: ["gender", "sex"] },
  { key: "mobilityAssistance", label: "Mobility assistance", required: false, aliases: ["mobility assistance", "mobility", "mobilityassistance"] },
  { key: "wheelchairAccess", label: "Wheelchair access", required: false, aliases: ["wheelchair access", "wheelchair", "wheelchairaccess"] },
  { key: "accessibilityNotes", label: "Accessibility notes", required: false, aliases: ["accessibility notes", "accessibility", "mobility notes"] },
  { key: "isVip", label: "VIP", required: false, aliases: ["vip", "is vip", "isvip", "special placement"] },
  { key: "notes", label: "Organiser notes", required: false, aliases: ["notes", "organiser notes", "organizer notes", "comments"] },
  { key: "status", label: "Status", required: false, aliases: ["status", "rsvp status"] },
] as const;

export type GuestFieldKey = (typeof GUEST_FIELDS)[number]["key"];
/** Column index -> field (or null to ignore the column). */
export type ColumnMapping = Array<GuestFieldKey | null>;

export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

const normaliseHeader = (h: string) => h.trim().toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ");
/** A numeric age column must never be imported, whatever it is called. */
export const isNumericAgeHeader = (h: string) => ["age", "age years", "age in years", "years"].includes(normaliseHeader(h));

export function autoMapColumns(headers: string[]): ColumnMapping {
  const used = new Set<GuestFieldKey>();
  return headers.map((header) => {
    const h = normaliseHeader(header);
    if (isNumericAgeHeader(header)) return null;
    const field = GUEST_FIELDS.find((f) => !used.has(f.key) && (f.aliases as readonly string[]).includes(h));
    if (!field) return null;
    used.add(field.key);
    return field.key;
  });
}

export function mappingProblems(mapping: ColumnMapping): string[] {
  const problems: string[] = [];
  for (const field of GUEST_FIELDS) {
    const count = mapping.filter((m) => m === field.key).length;
    if (field.required && count === 0) problems.push(`Map a column to "${field.label}".`);
    if (count > 1) problems.push(`"${field.label}" is mapped to more than one column.`);
  }
  return problems;
}

export interface RowResult {
  /** Line number in the file (the header is row 1). */
  rowNumber: number;
  cells: string[];
  guest?: Guest;
  errors: string[];
  warnings: string[];
  /** Set when this row looks like a person already in the file or the list. */
  duplicateOf?: string;
}

const clean = (v: string | undefined) => (v ?? "").trim().replace(/\s+/g, " ");
const key = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function parseAgeGroup(raw: string): AgeGroup | string {
  const v = key(raw);
  if (/^\d+(\s\d+)?$/.test(v)) return "Numeric ages are not stored. Use child, adult or elderly.";
  if (["child", "children", "kid", "kids", "minor", "infant", "toddler"].includes(v)) return "child";
  if (["adult", "adults", "grown up"].includes(v)) return "adult";
  if (["elderly", "elder", "senior", "senior citizen", "older adult"].includes(v)) return "elderly";
  return v ? `Age group "${raw}" is not child, adult or elderly.` : "Age group is required.";
}

function parseDiet(raw: string): DietaryPreference | string {
  const v = key(raw);
  if (["vegetarian", "veg", "v"].includes(v)) return "vegetarian";
  if (["non vegetarian", "non veg", "nonveg", "nonvegetarian", "nv"].includes(v)) return "non_vegetarian";
  if (v === "jain") return "jain";
  if (v === "vegan") return "vegan";
  return v ? `Dietary preference "${raw}" is not vegetarian, non-vegetarian, jain or vegan.` : "Dietary preference is required.";
}

function parseGender(raw: string): { value: Gender; warning?: string } {
  const v = key(raw);
  if (["female", "f", "woman", "w", "girl"].includes(v)) return { value: "female" };
  if (["male", "m", "man", "boy"].includes(v)) return { value: "male" };
  if (["", "unspecified", "other", "x", "prefer not to say", "non binary", "nonbinary", "na", "n a"].includes(v)) return { value: "unspecified" };
  return { value: "unspecified", warning: `Gender "${raw}" not recognised; set to unspecified.` };
}

function parseBool(raw: string, label: string): boolean | string {
  const v = key(raw);
  if (["", "no", "n", "false", "0", "none"].includes(v)) return false;
  if (["yes", "y", "true", "1", "required"].includes(v)) return true;
  return `${label} "${raw}" should be yes or no.`;
}

function parseStatus(raw: string): GuestStatus | string {
  const v = key(raw);
  if (["", "active", "confirmed", "attending", "yes"].includes(v)) return "active";
  if (["cancelled", "canceled", "declined", "not attending", "no"].includes(v)) return "cancelled";
  return `Status "${raw}" should be active or cancelled.`;
}

/**
 * Validates every data row against the guest schema rules. Invalid rows are
 * reported, never silently dropped; possible duplicates are flagged, never
 * silently merged.
 */
export function validateRows(
  rows: string[][],
  mapping: ColumnMapping,
  options: { eventId: string; existing: Guest[]; now?: string },
): RowResult[] {
  const now = options.now ?? new Date().toISOString();
  const column = (field: GuestFieldKey) => mapping.indexOf(field);
  const seen = new Map<string, string>();
  for (const guest of options.existing) seen.set(`${key(guest.fullName)}|${key(guest.familyGroupId)}`, `"${guest.fullName}" already in the guest list`);

  return rows.map((cells, index) => {
    const rowNumber = index + 2;
    const errors: string[] = [];
    const warnings: string[] = [];
    const get = (field: GuestFieldKey) => {
      const c = column(field);
      return c < 0 ? "" : clean(cells[c]);
    };

    const fullName = get("fullName");
    if (!fullName) errors.push("Full name is required.");
    else if (fullName.length > 160) errors.push("Full name is longer than 160 characters.");

    const age = parseAgeGroup(get("ageGroup"));
    if (!["child", "adult", "elderly"].includes(age)) errors.push(age);

    const familyGroupId = get("familyGroupId");
    if (!familyGroupId) errors.push("Family group is required.");
    else if (familyGroupId.length > 100) errors.push("Family group is longer than 100 characters.");

    const relationshipToCouple = get("relationshipToCouple");
    if (!relationshipToCouple) errors.push("Relationship to couple is required.");
    else if (relationshipToCouple.length > 100) errors.push("Relationship to couple is longer than 100 characters.");

    const diet = parseDiet(get("dietaryPreference"));
    if (!["vegetarian", "non_vegetarian", "jain", "vegan"].includes(diet)) errors.push(diet);

    const gender = parseGender(get("gender"));
    if (gender.warning) warnings.push(gender.warning);

    const mobility = parseBool(get("mobilityAssistance"), "Mobility assistance");
    const wheelchair = parseBool(get("wheelchairAccess"), "Wheelchair access");
    const vip = parseBool(get("isVip"), "VIP");
    for (const b of [mobility, wheelchair, vip]) if (typeof b === "string") errors.push(b);

    const accessibilityNotes = get("accessibilityNotes");
    if (accessibilityNotes.length > 500) errors.push("Accessibility notes are longer than 500 characters.");
    const notes = get("notes");
    if (notes.length > 1000) errors.push("Notes are longer than 1000 characters.");

    const status = parseStatus(get("status"));
    if (status !== "active" && status !== "cancelled") errors.push(status);

    let duplicateOf: string | undefined;
    if (fullName && familyGroupId) {
      const dupKey = `${key(fullName)}|${key(familyGroupId)}`;
      duplicateOf = seen.get(dupKey);
      if (duplicateOf) warnings.push(`Possible duplicate of ${duplicateOf}.`);
      else seen.set(dupKey, `row ${rowNumber}`);
    }

    if (errors.length > 0) return { rowNumber, cells, errors, warnings, duplicateOf };

    const accessibility =
      mobility === true || wheelchair === true || accessibilityNotes
        ? { mobilityAssistance: mobility === true, wheelchairAccess: wheelchair === true, ...(accessibilityNotes ? { notes: accessibilityNotes } : {}) }
        : undefined;
    const guest: Guest = {
      id: newId(),
      eventId: options.eventId,
      fullName,
      ageGroup: age as AgeGroup,
      familyGroupId,
      relationshipToCouple,
      relationshipToGuests: [],
      dietaryPreference: diet as DietaryPreference,
      ...(accessibility ? { accessibility } : {}),
      ...(vip === true ? { isVip: true } : {}),
      ...(notes ? { notes } : {}),
      status: status as GuestStatus,
      gender: gender.value,
      createdAt: now,
      updatedAt: now,
    };
    return { rowNumber, cells, guest, errors, warnings, duplicateOf };
  });
}

export const TEMPLATE_HEADERS = [
  "Full name",
  "Age group",
  "Family group",
  "Relationship to couple",
  "Dietary preference",
  "Gender",
  "Mobility assistance",
  "Wheelchair access",
  "Accessibility notes",
  "VIP",
  "Notes",
];

export const TEMPLATE_EXAMPLE_ROWS = [
  ["Meera Sharma", "adult", "sharma-family", "Bride's aunt", "vegetarian", "female", "no", "no", "", "no", ""],
  ["Rohan Sharma", "child", "sharma-family", "Bride's cousin", "vegetarian", "male", "no", "no", "", "no", "Sits with parents"],
  ["Kamala Iyer", "elderly", "iyer-family", "Groom's grandmother", "jain", "female", "yes", "no", "Needs a seat near the aisle", "yes", ""],
];

export function errorReportRows(headers: string[], results: RowResult[]): string[][] {
  return [["Row", ...headers, "Problems"], ...results.filter((r) => r.errors.length > 0).map((r) => [String(r.rowNumber), ...headers.map((_, i) => r.cells[i] ?? ""), r.errors.join(" ")])];
}
