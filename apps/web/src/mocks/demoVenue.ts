import contractVenueFixture from "../../../../packages/contracts/fixtures/venue.valid.json";
import { generateChairs, newId } from "../domain/geometry";
import type { SeatingTable, TableShape, Venue, VenueObject, VenueObjectType, WeddingEvent } from "../domain/venue";

/** Synthetic demo data only. Shares the event ID used by the contract fixtures. */
export const DEMO_EVENT_ID = "20000000-0000-4000-8000-000000000001";
const DEMO_VENUE_ID = "30000000-0000-4000-8000-000000000002";
const CREATED_AT = "2026-12-18T09:00:00Z";

export const demoEvent: WeddingEvent = {
  id: DEMO_EVENT_ID,
  name: "Aarav & Ananya Wedding",
  ownerCognitoSub: "demo-owner",
  status: "active",
  venueId: DEMO_VENUE_ID,
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
};

/** Deterministic UUIDs (v4 layout) so the demo venue is identical on every load. */
function demoUuid(prefix: string, n: number): string {
  return `${prefix}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function obj(
  n: number,
  type: VenueObjectType,
  x: number,
  y: number,
  width: number,
  height: number,
  label: string,
  rotationDegrees = 0,
): VenueObject {
  return { id: demoUuid("41000000", n), type, position: { x, y }, dimensions: { width, height }, rotationDegrees, label };
}

function table(
  n: number,
  label: string,
  shape: TableShape,
  capacity: number,
  x: number,
  y: number,
  width: number,
  height: number,
): SeatingTable {
  const base = { shape, capacity, dimensions: { width, height } };
  return {
    id: demoUuid("51000000", n),
    label,
    ...base,
    position: { x, y },
    rotationDegrees: 0,
    locked: false,
    chairs: generateChairs(base, [], (i) => demoUuid("61000000", n * 1000 + i)),
  };
}

/**
 * A 60 m × 42 m indoor banquet hall: 59 tables, 596 seats, sized for the 400–500 guest demo with room to spare.
 * Every table, chairs included, stays clear of the aisle, pillars, entrance, exits and the staff-only zone, so
 * the optimizer treats all 596 seats as usable (it skips tables that overlap those objects).
 */
export function buildDemoVenue(): Venue {
  const objects: VenueObject[] = [
    obj(1, "stage", 30, 2.5, 18, 3.5, "Main stage"),
    obj(2, "mandap", 7, 6, 8, 8, "Mandap"),
    obj(3, "dance_floor", 30, 10, 14, 7, "Dance floor"),
    obj(4, "entrance", 30, 41.5, 7, 1, "Main entrance"),
    obj(5, "exit", 0.5, 34, 1, 3, "Side exit"),
    obj(6, "exit", 59.5, 37, 1, 3, "Garden exit"),
    obj(7, "walkway", 30, 27.5, 3.5, 27, "Centre aisle"),
    obj(8, "buffet", 57.5, 22, 2.5, 18, "Buffet"),
    obj(9, "service_area", 54, 5, 7, 6, "Catering service"),
    obj(10, "pillar", 12, 19, 0.8, 0.8, "Pillar A"),
    obj(11, "pillar", 48, 19, 0.8, 0.8, "Pillar B"),
    obj(12, "pillar", 12, 31, 0.8, 0.8, "Pillar C"),
    obj(13, "pillar", 48, 31, 0.8, 0.8, "Pillar D"),
    obj(14, "decoration", 19.5, 2.5, 1.2, 1.2, "Floral stand"),
    obj(15, "decoration", 40.5, 2.5, 1.2, 1.2, "Floral stand"),
    obj(16, "decoration", 25.5, 40.5, 1, 1, "Welcome flowers"),
    obj(17, "decoration", 34.5, 40.5, 1, 1, "Welcome flowers"),
    obj(18, "no_placement_zone", 55, 39.5, 6, 4, "Staff only"),
  ];

  const tables: SeatingTable[] = [];
  let n = 1;
  const round = (x: number, y: number) => tables.push(table(n++, `Table ${n - 1}`, "round", 10, x, y, 2, 2));
  tables.push(table(n++, "Family table", "long", 16, 7, 13.5, 8, 1.2));

  // Front row beside the dance floor, then six rows either side of the centre aisle.
  for (const x of [16, 20, 40, 44, 52]) round(x, 11);
  const left = [4, 8, 16, 20, 24];
  const right = [36, 40, 44, 52];
  for (const y of [17, 21, 25, 29, 33, 37]) {
    for (const x of left) round(x, y);
    for (const x of right) if (!(x === 52 && y === 37)) round(x, y); // that spot is the staff-only zone
  }

  return {
    id: DEMO_VENUE_ID,
    eventId: DEMO_EVENT_ID,
    name: "Royal Garden Banquet Hall",
    venueType: "indoor",
    dimensions: { width: 60, height: 42, unit: "meters" },
    geometryVersion: 1,
    objects,
    tables,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
}

/** The shared contract fixture from packages/contracts, loaded unchanged. */
export function buildContractFixtureVenue(): Venue {
  return structuredClone(contractVenueFixture) as Venue;
}

export function buildBlankVenue(): Venue {
  const now = new Date().toISOString();
  return {
    id: newId(),
    eventId: DEMO_EVENT_ID,
    name: "Blank venue",
    venueType: "indoor",
    dimensions: { width: 40, height: 30, unit: "meters" },
    geometryVersion: 1,
    objects: [],
    tables: [],
    createdAt: now,
    updatedAt: now,
  };
}

export const VENUE_TEMPLATES = [
  { id: "royal-banquet", label: "Royal Garden Banquet Hall (demo)", build: buildDemoVenue },
  { id: "contract-fixture", label: "Garden Pavilion (shared contract fixture)", build: buildContractFixtureVenue },
  { id: "blank", label: "Blank canvas", build: buildBlankVenue },
] as const;
