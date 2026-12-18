import type { Chair, Point, SeatingTable, Size, TableShape, Venue } from "./venue";

/** Gap between a table edge and the centre of its chairs, in metres. */
export const CHAIR_CLEARANCE_M = 0.45;
/** Positions snap to this step when a drag ends, in metres. */
export const POSITION_SNAP_M = 0.1;

export function newId(): string {
  return crypto.randomUUID();
}

export function roundTo(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function snap(value: number, step = POSITION_SNAP_M): number {
  return roundTo(Math.round(value / step) * step, 3);
}

/** Keeps rotation inside the schema range by mapping it to [0, 360]. */
export function normalizeDegrees(degrees: number): number {
  const d = degrees % 360;
  return roundTo(d < 0 ? d + 360 : d, 1);
}

export function clampToVenue(point: Point, venue: Pick<Venue, "dimensions">): Point {
  return {
    x: Math.min(Math.max(point.x, 0), venue.dimensions.width),
    y: Math.min(Math.max(point.y, 0), venue.dimensions.height),
  };
}

type ChairLayout = { position: Point; rotationDegrees: number };

function layoutChairs(shape: TableShape, capacity: number, size: Size): ChairLayout[] {
  const layouts: ChairLayout[] = [];
  if (capacity <= 0) return layouts;

  if (shape === "round" || shape === "custom") {
    const rx = size.width / 2 + CHAIR_CLEARANCE_M;
    const ry = size.height / 2 + CHAIR_CLEARANCE_M;
    for (let i = 0; i < capacity; i += 1) {
      const angle = -90 + (360 * i) / capacity; // first chair at the top
      const rad = (angle * Math.PI) / 180;
      layouts.push({
        position: { x: rx * Math.cos(rad), y: ry * Math.sin(rad) },
        rotationDegrees: normalizeDegrees(angle + 180), // face the table centre
      });
    }
    return layouts;
  }

  // Rectangular and long tables: seat guests along the two long sides.
  const alongX = size.width >= size.height;
  const length = alongX ? size.width : size.height;
  const halfDepth = (alongX ? size.height : size.width) / 2 + CHAIR_CLEARANCE_M;
  const first = Math.ceil(capacity / 2);
  const second = capacity - first;
  const side = (count: number, sign: 1 | -1) => {
    for (let i = 0; i < count; i += 1) {
      const along = -length / 2 + (length * (i + 0.5)) / count;
      const across = sign * halfDepth;
      const position = alongX ? { x: along, y: across } : { x: across, y: along };
      // Face the table: chairs at -Y face +Y (90°), at +Y face -Y (270°), etc.
      const rotationDegrees = alongX ? (sign < 0 ? 90 : 270) : sign < 0 ? 0 : 180;
      layouts.push({ position, rotationDegrees });
    }
  };
  side(first, -1);
  side(second, 1);
  return layouts;
}

/**
 * Builds chairs for a table deterministically from its shape, capacity and size.
 * Existing chair IDs and lock states are kept by index so assignments that
 * reference a chair survive a resize.
 */
export function generateChairs(
  table: Pick<SeatingTable, "shape" | "capacity" | "dimensions">,
  previous: Chair[] = [],
  idFor: (index: number) => string = () => newId(),
): Chair[] {
  return layoutChairs(table.shape, table.capacity, table.dimensions).map((layout, index) => ({
    id: previous[index]?.id ?? idFor(index),
    position: { x: roundTo(layout.position.x, 3), y: roundTo(layout.position.y, 3) },
    rotationDegrees: layout.rotationDegrees,
    locked: previous[index]?.locked ?? false,
  }));
}

/*
 * 3D adapter: canonical floor point (x, y) -> Three.js world [x, elevation, y],
 * and canonical clockwise degrees -> rotation about world +Y of -radians.
 *
 * docs/DECISIONS.md freezes the mapping as (x, 0, -y). With Three.js's
 * right-handed axes that mapping mirrors the plan: walking in from the
 * entrance, tables that are on your left in 2D would be on your right in 3D.
 * (x, 0, y) keeps 2D and 3D the same way round. Every 3D conversion goes
 * through these two functions, so a team decision either way is a one-line
 * change. See apps/web/README.md.
 */
export function toWorld(point: Point, elevation = 0): [number, number, number] {
  return [point.x, elevation, point.y];
}

export function toWorldRotationY(rotationDegrees: number): number {
  return (-rotationDegrees * Math.PI) / 180;
}

export function seatCount(venue: Pick<Venue, "tables">): number {
  return venue.tables.reduce((total, table) => total + table.capacity, 0);
}
