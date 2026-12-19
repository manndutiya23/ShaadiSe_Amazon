import { CHAIR_CLEARANCE_M } from "../../domain/geometry";
import type { Point, SeatingTable, Venue, VenueObject } from "../../domain/venue";

/**
 * Simplified walking route from the main entrance to a guest's chair, found on a 0.5 m grid over the
 * actual venue layout. It goes around tables (with their chairs), the stage, mandap, buffet, pillars and other
 * obstacles, and prefers walkways. It is a guide drawn on the plan, not precise indoor navigation.
 */

const CELL = 0.5;
const BLOCKING: ReadonlySet<string> = new Set(["stage", "mandap", "buffet", "service_area", "pillar", "no_placement_zone", "decoration"]);
const PREFERRED: ReadonlySet<string> = new Set(["walkway", "entrance", "exit"]);
const SLOW: ReadonlySet<string> = new Set(["dance_floor"]);

/** Canonical rotation is clockwise from +X with +Y down, so the usual rotation matrix applies. */
export function rotateOffset(offset: Point, degrees: number): Point {
  const r = (degrees * Math.PI) / 180;
  return { x: offset.x * Math.cos(r) - offset.y * Math.sin(r), y: offset.x * Math.sin(r) + offset.y * Math.cos(r) };
}

export function chairPosition(table: SeatingTable, chairId: string | undefined): Point {
  const chair = table.chairs.find((c) => c.id === chairId) ?? table.chairs[0];
  if (!chair) return table.position;
  const o = rotateOffset(chair.position, table.rotationDegrees);
  return { x: table.position.x + o.x, y: table.position.y + o.y };
}

function insideRect(p: Point, centre: Point, w: number, h: number, rotation: number, pad: number): boolean {
  const local = rotateOffset({ x: p.x - centre.x, y: p.y - centre.y }, -rotation);
  return Math.abs(local.x) <= w / 2 + pad && Math.abs(local.y) <= h / 2 + pad;
}

function insideTable(p: Point, t: SeatingTable, pad: number): boolean {
  if (t.shape === "round") {
    const r = Math.max(t.dimensions.width, t.dimensions.height) / 2 + pad;
    return (p.x - t.position.x) ** 2 + (p.y - t.position.y) ** 2 <= r * r;
  }
  return insideRect(p, t.position, t.dimensions.width, t.dimensions.height, t.rotationDegrees, pad);
}

const inObject = (p: Point, o: VenueObject, pad = 0) => insideRect(p, o.position, o.dimensions.width, o.dimensions.height, o.rotationDegrees, pad);

export interface Route {
  points: Point[];
  lengthMeters: number;
  start: Point;
  startLabel: string;
}

export function findRoute(venue: Venue, tableId: string, chairId: string | undefined): Route | null {
  const table = venue.tables.find((t) => t.id === tableId);
  if (!table) return null;
  const entrance = venue.objects.find((o) => o.type === "entrance") ?? venue.objects.find((o) => o.type === "exit");
  const cols = Math.ceil(venue.dimensions.width / CELL);
  const rows = Math.ceil(venue.dimensions.height / CELL);
  const centreOf = (c: number, r: number): Point => ({ x: (c + 0.5) * CELL, y: (r + 0.5) * CELL });
  const cellOf = (p: Point) => ({ c: Math.min(cols - 1, Math.max(0, Math.floor(p.x / CELL))), r: Math.min(rows - 1, Math.max(0, Math.floor(p.y / CELL))) });

  // Cost per cell: Infinity = blocked.
  const cost = new Float32Array(cols * rows).fill(1);
  const blockers = venue.objects.filter((o) => BLOCKING.has(o.type));
  const preferred = venue.objects.filter((o) => PREFERRED.has(o.type));
  const slow = venue.objects.filter((o) => SLOW.has(o.type));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = centreOf(c, r);
      const i = r * cols + c;
      if (blockers.some((o) => inObject(p, o, 0.15)) || venue.tables.some((t) => t.id !== tableId && insideTable(p, t, CHAIR_CLEARANCE_M + 0.15))) {
        cost[i] = Infinity;
        continue;
      }
      if (preferred.some((o) => inObject(p, o))) cost[i] = 0.7;
      else if (slow.some((o) => inObject(p, o))) cost[i] = 2.5;
      // The target table top itself is not walkable, only the space around it.
      if (insideTable(p, table, -0.05)) cost[i] = Infinity;
    }
  }

  const goalPoint = chairPosition(table, chairId);
  const startPoint = entrance ? { x: entrance.position.x, y: Math.min(entrance.position.y, venue.dimensions.height - CELL) } : { x: venue.dimensions.width / 2, y: venue.dimensions.height - CELL };
  const start = cellOf(startPoint);
  const goal = cellOf(goalPoint);
  cost[start.r * cols + start.c] = Math.min(cost[start.r * cols + start.c], 1);
  cost[goal.r * cols + goal.c] = 1;

  // A* with 8 neighbours and an octile heuristic.
  const g = new Float32Array(cols * rows).fill(Infinity);
  const from = new Int32Array(cols * rows).fill(-1);
  const closed = new Uint8Array(cols * rows);
  const open: number[] = []; // binary heap of indices, ordered by f
  const f = new Float32Array(cols * rows).fill(Infinity);
  const h = (i: number) => {
    const dx = Math.abs((i % cols) - goal.c), dy = Math.abs(Math.floor(i / cols) - goal.r);
    return 0.7 * (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy));
  };
  const pushHeap = (i: number) => {
    open.push(i);
    for (let k = open.length - 1; k > 0;) { const p = (k - 1) >> 1; if (f[open[p]] <= f[open[k]]) break; [open[p], open[k]] = [open[k], open[p]]; k = p; }
  };
  const popHeap = () => {
    const top = open[0]; const last = open.pop() as number;
    if (open.length) { open[0] = last; for (let k = 0; ;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < open.length && f[open[l]] < f[open[m]]) m = l; if (r < open.length && f[open[r]] < f[open[m]]) m = r; if (m === k) break; [open[m], open[k]] = [open[k], open[m]]; k = m; } }
    return top;
  };
  const startIdx = start.r * cols + start.c, goalIdx = goal.r * cols + goal.c;
  g[startIdx] = 0; f[startIdx] = h(startIdx); pushHeap(startIdx);
  while (open.length) {
    const cur = popHeap();
    if (cur === goalIdx) break;
    if (closed[cur]) continue;
    closed[cur] = 1;
    const cc = cur % cols, cr = Math.floor(cur / cols);
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const nc = cc + dc, nr = cr + dr;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const ni = nr * cols + nc;
      if (closed[ni] || cost[ni] === Infinity) continue;
      // No corner cutting past blocked cells.
      if (dr && dc && (cost[cr * cols + nc] === Infinity || cost[nr * cols + cc] === Infinity)) continue;
      const step = (dr && dc ? Math.SQRT2 : 1) * cost[ni];
      const ng = g[cur] + step;
      if (ng < g[ni]) { g[ni] = ng; from[ni] = cur; f[ni] = ng + h(ni); pushHeap(ni); }
    }
  }
  if (g[goalIdx] === Infinity) return null;

  const cells: number[] = [];
  for (let i = goalIdx; i !== -1; i = from[i]) cells.push(i);
  cells.reverse();
  // Keep only the corners of the path.
  const raw = cells.map((i) => centreOf(i % cols, Math.floor(i / cols)));
  const points: Point[] = [startPoint];
  for (let i = 1; i < raw.length - 1; i++) {
    const a = raw[i - 1], b = raw[i], c = raw[i + 1];
    if (Math.sign(b.x - a.x) !== Math.sign(c.x - b.x) || Math.sign(b.y - a.y) !== Math.sign(c.y - b.y)) points.push(b);
  }
  points.push(goalPoint);
  const lengthMeters = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0);
  return { points, lengthMeters, start: startPoint, startLabel: entrance?.label ?? "the entrance" };
}
