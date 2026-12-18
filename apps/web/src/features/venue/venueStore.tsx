import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, type ReactNode } from "react";
import { clampToVenue, generateChairs, newId, normalizeDegrees, roundTo } from "../../domain/geometry";
import {
  TABLE_CAPACITY_MAX,
  TABLE_CAPACITY_MIN,
  type Point,
  type SeatingTable,
  type TableShape,
  type Venue,
  type VenueObject,
  type VenueObjectType,
} from "../../domain/venue";
import { venueService } from "../../lib/venueService";
import { DEMO_EVENT_ID } from "../../mocks/demoVenue";
import { OBJECT_DEFAULTS, TABLE_DEFAULTS } from "./objectStyles";

/** Selection is renderer/UI state shared by 2D and 3D; it is never saved with the venue. */
export type Selection = { kind: "table" | "object"; id: string } | null;
export type SaveState = "loading" | "saved" | "unsaved" | "saving" | "error";
export type TablePatch = Partial<Omit<SeatingTable, "id" | "chairs">>;
export type ObjectPatch = Partial<Omit<VenueObject, "id">>;

interface State {
  venue: Venue | null;
  selection: Selection;
  saveState: SaveState;
  error: string | null;
}

type Action =
  | { type: "loaded"; venue: Venue }
  | { type: "replace"; venue: Venue }
  | { type: "select"; selection: Selection }
  | { type: "move"; kind: "table" | "object"; id: string; position: Point }
  | { type: "updateTable"; id: string; patch: TablePatch }
  | { type: "updateObject"; id: string; patch: ObjectPatch }
  | { type: "updateVenue"; patch: Partial<Pick<Venue, "name" | "venueType">> & { width?: number; height?: number } }
  | { type: "addTable"; shape: TableShape }
  | { type: "addObject"; objectType: VenueObjectType }
  | { type: "deleteSelected" }
  | { type: "saving" }
  | { type: "saved"; venue: Venue }
  | { type: "failed"; error: string };

function edited(state: State, venue: Venue): State {
  return { ...state, venue, saveState: "unsaved", error: null };
}

function nextTableLabel(venue: Venue): string {
  const used = new Set(venue.tables.map((t) => t.label));
  let n = venue.tables.length + 1;
  while (used.has(`Table ${n}`)) n += 1;
  return `Table ${n}`;
}

function reducer(state: State, action: Action): State {
  if (action.type === "loaded") return { venue: action.venue, selection: null, saveState: "saved", error: null };
  if (action.type === "saving") return { ...state, saveState: "saving" };
  if (action.type === "failed") return { ...state, saveState: "error", error: action.error };
  if (action.type === "select") return { ...state, selection: action.selection };

  const venue = state.venue;
  if (!venue) return state;
  // The save resolves with the layout as it was when Save was clicked, so an
  // edit applied meanwhile would be overwritten. The workspace is blocked
  // while saving; this guard also drops edits that slip through (e.g. keys).
  if (state.saveState === "saving" && action.type !== "saved") return state;

  switch (action.type) {
    case "replace":
      return { ...edited(state, action.venue), selection: null };
    case "saved":
      return { ...state, venue: action.venue, saveState: "saved", error: null };
    case "move": {
      const position = clampToVenue(
        { x: roundTo(action.position.x, 3), y: roundTo(action.position.y, 3) },
        venue,
      );
      if (action.kind === "table") {
        return edited(state, {
          ...venue,
          tables: venue.tables.map((t) => (t.id === action.id && !t.locked ? { ...t, position } : t)),
        });
      }
      return edited(state, {
        ...venue,
        objects: venue.objects.map((o) => (o.id === action.id ? { ...o, position } : o)),
      });
    }
    case "updateTable": {
      return edited(state, {
        ...venue,
        tables: venue.tables.map((t) => {
          if (t.id !== action.id) return t;
          const next: SeatingTable = { ...t, ...action.patch };
          next.capacity = Math.min(Math.max(Math.round(next.capacity), TABLE_CAPACITY_MIN), TABLE_CAPACITY_MAX);
          next.rotationDegrees = normalizeDegrees(next.rotationDegrees);
          if (next.shape === "round") {
            const d = Math.max(next.dimensions.width, next.dimensions.height);
            next.dimensions = { width: d, height: d };
          }
          const geometryChanged =
            next.shape !== t.shape ||
            next.capacity !== t.capacity ||
            next.dimensions.width !== t.dimensions.width ||
            next.dimensions.height !== t.dimensions.height;
          if (geometryChanged) next.chairs = generateChairs(next, t.chairs);
          return next;
        }),
      });
    }
    case "updateObject":
      return edited(state, {
        ...venue,
        objects: venue.objects.map((o) => {
          if (o.id !== action.id) return o;
          const next = { ...o, ...action.patch };
          next.rotationDegrees = normalizeDegrees(next.rotationDegrees);
          return next;
        }),
      });
    case "updateVenue": {
      const { width, height, ...rest } = action.patch;
      return edited(state, {
        ...venue,
        ...rest,
        dimensions: {
          ...venue.dimensions,
          width: width !== undefined ? Math.max(5, roundTo(width, 2)) : venue.dimensions.width,
          height: height !== undefined ? Math.max(5, roundTo(height, 2)) : venue.dimensions.height,
        },
      });
    }
    case "addTable": {
      const defaults = TABLE_DEFAULTS[action.shape];
      const base = { shape: action.shape, capacity: defaults.capacity, dimensions: { ...defaults.dimensions } };
      const created: SeatingTable = {
        id: newId(),
        label: nextTableLabel(venue),
        ...base,
        position: { x: venue.dimensions.width / 2, y: venue.dimensions.height / 2 },
        rotationDegrees: 0,
        locked: false,
        chairs: generateChairs(base),
      };
      return {
        ...edited(state, { ...venue, tables: [...venue.tables, created] }),
        selection: { kind: "table", id: created.id },
      };
    }
    case "addObject": {
      const defaults = OBJECT_DEFAULTS[action.objectType];
      const created: VenueObject = {
        id: newId(),
        type: action.objectType,
        position: { x: venue.dimensions.width / 2, y: venue.dimensions.height / 2 },
        dimensions: { ...defaults.dimensions },
        rotationDegrees: 0,
        label: defaults.label,
      };
      return {
        ...edited(state, { ...venue, objects: [...venue.objects, created] }),
        selection: { kind: "object", id: created.id },
      };
    }
    case "deleteSelected": {
      const sel = state.selection;
      if (!sel) return state;
      if (sel.kind === "table") {
        const target = venue.tables.find((t) => t.id === sel.id);
        if (!target || target.locked) return state;
        return { ...edited(state, { ...venue, tables: venue.tables.filter((t) => t.id !== sel.id) }), selection: null };
      }
      return { ...edited(state, { ...venue, objects: venue.objects.filter((o) => o.id !== sel.id) }), selection: null };
    }
  }
}

interface VenueStore extends State {
  dispatch: (action: Action) => void;
  save: () => Promise<void>;
  serviceMode: "mock" | "live";
}

const VenueContext = createContext<VenueStore | null>(null);

export function VenueProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, { venue: null, selection: null, saveState: "loading", error: null });

  useEffect(() => {
    let cancelled = false;
    venueService
      .getVenue(DEMO_EVENT_ID)
      .then((venue) => !cancelled && dispatch({ type: "loaded", venue }))
      .catch((error: unknown) => !cancelled && dispatch({ type: "failed", error: String(error) }));
    return () => {
      cancelled = true;
    };
  }, []);

  // Closing or reloading the tab would lose unsaved or in-flight changes:
  // ask the browser to show its standard "Leave site?" prompt.
  const hasPendingChanges = state.saveState === "unsaved" || state.saveState === "saving" || state.saveState === "error";
  useEffect(() => {
    if (!hasPendingChanges) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasPendingChanges]);

  const save = useCallback(async () => {
    if (!state.venue || state.saveState === "saving") return;
    dispatch({ type: "saving" });
    try {
      dispatch({ type: "saved", venue: await venueService.saveVenue(state.venue) });
    } catch (error) {
      dispatch({ type: "failed", error: error instanceof Error ? error.message : String(error) });
    }
  }, [state.venue, state.saveState]);

  const value = useMemo(() => ({ ...state, dispatch, save, serviceMode: venueService.mode }), [state, save]);
  return <VenueContext.Provider value={value}>{children}</VenueContext.Provider>;
}

export function useVenueStore(): VenueStore {
  const store = useContext(VenueContext);
  if (!store) throw new Error("useVenueStore must be used inside <VenueProvider>");
  return store;
}

export function findSelected(venue: Venue, selection: Selection) {
  if (!selection) return null;
  if (selection.kind === "table") {
    const table = venue.tables.find((t) => t.id === selection.id);
    return table ? ({ kind: "table", item: table } as const) : null;
  }
  const object = venue.objects.find((o) => o.id === selection.id);
  return object ? ({ kind: "object", item: object } as const) : null;
}
