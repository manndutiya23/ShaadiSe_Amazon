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

/** A 48 m × 36 m indoor banquet hall seating ~400 guests. */
export function buildDemoVenue(): Venue {
  const objects: VenueObject[] = [
    obj(1, "stage", 24, 2, 16, 3, "Main stage"),
    obj(2, "mandap", 6, 5, 7, 7, "Mandap"),
    obj(3, "dance_floor", 24, 9, 12, 7, "Dance floor"),
    obj(4, "entrance", 24, 35.5, 6, 1, "Main entrance"),
    obj(5, "exit", 0.5, 28, 1, 3, "Side exit"),
    obj(6, "exit", 47.5, 32, 1, 3, "Garden exit"),
    obj(7, "walkway", 24, 24.25, 3.5, 23.5, "Centre aisle"),
    obj(8, "buffet", 45.5, 20, 2.5, 16, "Buffet"),
    obj(9, "service_area", 44, 4, 6, 5, "Catering service"),
    obj(10, "pillar", 11.5, 17, 0.8, 0.8, "Pillar A"),
    obj(11, "pillar", 36.5, 17, 0.8, 0.8, "Pillar B"),
    obj(12, "pillar", 11.5, 29, 0.8, 0.8, "Pillar C"),
    obj(13, "pillar", 36.5, 29, 0.8, 0.8, "Pillar D"),
    obj(14, "decoration", 14.5, 2, 1.2, 1.2, "Floral stand"),
    obj(15, "decoration", 33.5, 2, 1.2, 1.2, "Floral stand"),
    obj(16, "decoration", 20, 34.5, 1, 1, "Welcome flowers"),
    obj(17, "decoration", 28, 34.5, 1, 1, "Welcome flowers"),
    obj(18, "no_placement_zone", 44, 33.5, 6, 4, "Staff only"),
  ];

  const tables: SeatingTable[] = [];
  let n = 1;
  tables.push(table(n++, "Family table", "long", 16, 5.5, 11, 8, 1.2));

  const columns = [3.5, 7.5, 15.5, 19.5, 28.5, 32.5, 40.5];
  for (const x of [15.5, 32.5, 40.5]) tables.push(table(n++, `Table ${n - 1}`, "round", 10, x, 11, 2, 2));
  for (const y of [15, 19, 23, 27, 31]) {
    for (const x of columns) tables.push(table(n++, `Table ${n - 1}`, "round", 10, x, y, 2, 2));
  }

  return {
    id: DEMO_VENUE_ID,
    eventId: DEMO_EVENT_ID,
    name: "Royal Garden Banquet Hall",
    venueType: "indoor",
    dimensions: { width: 48, height: 36, unit: "meters" },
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
