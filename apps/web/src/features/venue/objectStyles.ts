import type { Size, TableShape, VenueObjectType } from "../../domain/venue";

export const OBJECT_DEFAULTS: Record<VenueObjectType, { label: string; dimensions: Size; fill: string; stroke: string; dashed?: boolean }> = {
  stage: { label: "Stage", dimensions: { width: 12, height: 3 }, fill: "#5a2a3c", stroke: "#d6bd91" },
  mandap: { label: "Mandap", dimensions: { width: 6, height: 6 }, fill: "#7a2e2a", stroke: "#e0b864" },
  dance_floor: { label: "Dance floor", dimensions: { width: 10, height: 8 }, fill: "#3b3a46", stroke: "#b9b4d8" },
  entrance: { label: "Entrance", dimensions: { width: 4, height: 1 }, fill: "#c9a96a", stroke: "#f2dcae" },
  exit: { label: "Exit", dimensions: { width: 1, height: 3 }, fill: "#3f6b55", stroke: "#95bc91" },
  walkway: { label: "Walkway", dimensions: { width: 3, height: 10 }, fill: "#5e2430", stroke: "#a85a66", dashed: true },
  pillar: { label: "Pillar", dimensions: { width: 0.8, height: 0.8 }, fill: "#8d877c", stroke: "#d4cfc4" },
  buffet: { label: "Buffet", dimensions: { width: 2.5, height: 8 }, fill: "#4c3b26", stroke: "#cfa96b" },
  service_area: { label: "Service area", dimensions: { width: 5, height: 4 }, fill: "#34383a", stroke: "#8b9294" },
  no_placement_zone: { label: "No-placement zone", dimensions: { width: 4, height: 4 }, fill: "#5a2224", stroke: "#d0686a", dashed: true },
  decoration: { label: "Decoration", dimensions: { width: 1, height: 1 }, fill: "#6b3f58", stroke: "#e3a6c4" },
};

export const TABLE_DEFAULTS: Record<TableShape, { label: string; capacity: number; dimensions: Size }> = {
  round: { label: "Round table", capacity: 10, dimensions: { width: 2, height: 2 } },
  rectangular: { label: "Rectangular table", capacity: 8, dimensions: { width: 2.4, height: 1 } },
  long: { label: "Long family table", capacity: 16, dimensions: { width: 8, height: 1.2 } },
  custom: { label: "Custom table", capacity: 6, dimensions: { width: 1.8, height: 1.8 } },
};

export const TABLE_COLORS = {
  cloth: "#efe7d8",
  clothStroke: "#bfae8e",
  chair: "#cbb48a",
  chairLocked: "#8f7a52",
  selected: "#e8c27a",
  locked: "#d6bd91",
};

export function objectTypeLabel(type: VenueObjectType): string {
  return OBJECT_DEFAULTS[type].label;
}
