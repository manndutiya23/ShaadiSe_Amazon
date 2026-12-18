/**
 * Venue domain types for the web app.
 *
 * These mirror the canonical JSON Schemas in packages/contracts/schemas/
 * (event, venue, venue-object, seating-table, chair). The schemas stay the
 * source of truth: if a schema changes, change this file to match. Replace
 * these with imports from @shaadise/contracts once that package exports types.
 *
 * Geometry convention (frozen, docs/DECISIONS.md): metres, origin top-left,
 * +X right, +Y down, rotationDegrees clockwise from +X.
 * Working assumption shared with the optimizer (services/optimizer/app/solver/geometry.py):
 * `position` is the CENTRE of a table or object, and chair positions are offsets
 * from the table centre in the table's own (rotated) frame.
 */

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };

export const VENUE_OBJECT_TYPES = [
  "stage",
  "mandap",
  "dance_floor",
  "entrance",
  "exit",
  "walkway",
  "pillar",
  "buffet",
  "service_area",
  "no_placement_zone",
  "decoration",
] as const;
export type VenueObjectType = (typeof VENUE_OBJECT_TYPES)[number];

export const TABLE_SHAPES = ["round", "rectangular", "long", "custom"] as const;
export type TableShape = (typeof TABLE_SHAPES)[number];

export interface VenueObject {
  id: string;
  type: VenueObjectType;
  position: Point;
  dimensions: Size;
  rotationDegrees: number;
  label?: string;
  properties?: Record<string, unknown>;
}

export interface Chair {
  id: string;
  position: Point;
  rotationDegrees?: number;
  locked: boolean;
}

export interface SeatingTable {
  id: string;
  label: string;
  shape: TableShape;
  /** 1–30 per schema. */
  capacity: number;
  position: Point;
  dimensions: Size;
  rotationDegrees: number;
  locked: boolean;
  chairs: Chair[];
}

export interface Venue {
  id: string;
  eventId: string;
  name: string;
  venueType: "indoor" | "outdoor";
  dimensions: Size & { unit: "meters" };
  geometryVersion: number;
  objects: VenueObject[];
  tables: SeatingTable[];
  createdAt: string;
  updatedAt: string;
}

export interface WeddingEvent {
  id: string;
  name: string;
  ownerCognitoSub: string;
  status: "draft" | "active" | "archived";
  venueId: string;
  createdAt: string;
  updatedAt: string;
}

export const TABLE_CAPACITY_MIN = 1;
export const TABLE_CAPACITY_MAX = 30;
