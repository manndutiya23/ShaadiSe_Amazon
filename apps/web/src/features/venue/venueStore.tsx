import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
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
import { useApiTarget } from "../../lib/apiTarget";
import { getVenue, putVenue } from "../../lib/awsEventApi";
import { useEventContext } from "../../lib/eventContext";
import { venueService } from "../../lib/venueService";
import { DEMO_EVENT_ID, VENUE_TEMPLATES } from "../../mocks/demoVenue";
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
  | { type: "reset" }
  /** The API has no venue for this event yet. */
  | { type: "missing" }
  /** Owner/coordinator picked a template for a new event's venue; it still has to be saved. */
  | { type: "draft"; venue: Venue }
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
  if (action.type === "reset") return { venue: null, selection: null, saveState: "loading", error: null };
  if (action.type === "missing") return { venue: null, selection: null, saveState: "saved", error: null };
  if (action.type === "draft") return { venue: action.venue, selection: null, saveState: "unsaved", error: null };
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
  /** False for an AWS event whose venue has never been saved to the API. */
  savedOnServer: boolean;
  /** AWS event without a saved venue: pick a template with startVenue. */
  missing: boolean;
  startVenue: (templateId: string) => void;
  /** AWS mode: why the layout cannot be changed (a seating draft or published plan exists), or null. */
  frozenReason: string | null;
  /** Set by the seating store; see VenueFreezeSync. */
  setFrozenReason: (reason: string | null) => void;
}

/** Actions that only load, select or report state; everything else changes the layout. */
const READ_ONLY_ACTIONS = new Set<Action["type"]>(["loaded", "reset", "missing", "select", "saving", "saved", "failed"]);

const VenueContext = createContext<VenueStore | null>(null);

export function VenueProvider({ children }: { children: ReactNode }) {
  const api = useApiTarget();
  const { event, source } = useEventContext();
  const [state, rawDispatch] = useReducer(reducer, { venue: null, selection: null, saveState: "loading", error: null });
  /** Geometry version saved on the API, or null when this AWS event has no venue yet. */
  const [serverVersion, setServerVersion] = useState<number | null>(null);
  const [missing, setMissing] = useState(false);
  const eventId = event?.eventId ?? null;
  const venueId = event?.venueId ?? "";
  const aws = source === "aws";

  useEffect(() => {
    let cancelled = false;
    rawDispatch({ type: "reset" });
    if (!eventId) return;
    if (!aws) {
      venueService
        .getVenue(DEMO_EVENT_ID)
        .then((venue) => !cancelled && rawDispatch({ type: "loaded", venue }))
        .catch((error: unknown) => !cancelled && rawDispatch({ type: "failed", error: String(error) }));
      return () => { cancelled = true; };
    }
    getVenue(api.request, eventId)
      .then((venue) => {
        if (cancelled) return;
        if (venue) {
          setServerVersion(venue.geometryVersion);
          rawDispatch({ type: "loaded", venue });
        } else {
          // Nothing saved for this event yet. Show an empty state rather than demo data that looks persisted.
          setServerVersion(null);
          setMissing(true);
          rawDispatch({ type: "missing" });
        }
      })
      .catch((error: unknown) => !cancelled && rawDispatch({ type: "failed", error: error instanceof Error ? error.message : String(error) }));
    return () => { cancelled = true; };
    // api.request changes with token refreshes; the event is what decides what to load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aws, eventId, venueId]);

  // Changing the venue after seating exists would make the saved draft or published plan stale
  // (the API then rejects optimization and publication), so the layout is frozen instead.
  const [frozenReason, setFrozenReason] = useState<string | null>(null);
  const frozenRef = useRef<string | null>(null);
  frozenRef.current = frozenReason;

  // A template swapped in on an AWS event keeps the event's venue identity, so the optimizer and API agree.
  const identity = useRef({ aws, eventId, venueId, serverVersion });
  identity.current = { aws, eventId, venueId, serverVersion };
  const dispatch = useCallback((action: Action) => {
    if (frozenRef.current && !READ_ONLY_ACTIONS.has(action.type)) return;
    const { aws: isAws, eventId: id, venueId: vid, serverVersion: version } = identity.current;
    if (isAws && id && action.type === "replace") {
      rawDispatch({ ...action, venue: { ...action.venue, id: vid, eventId: id, geometryVersion: version ?? 1 } });
      return;
    }
    rawDispatch(action);
  }, []);

  const startVenue = useCallback((templateId: string) => {
    const template = VENUE_TEMPLATES.find((t) => t.id === templateId);
    if (!template || !eventId) return;
    setMissing(false);
    rawDispatch({ type: "draft", venue: { ...template.build(), id: venueId, eventId, geometryVersion: 1 } });
  }, [eventId, venueId]);

  // Closing or reloading the tab would lose unsaved or in-flight changes:
  // ask the browser to show its standard "Leave site?" prompt.
  const hasPendingChanges = state.saveState === "unsaved" || state.saveState === "saving" || (state.saveState === "error" && state.venue !== null);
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
    if (frozenRef.current) {
      rawDispatch({ type: "failed", error: frozenRef.current });
      return;
    }
    rawDispatch({ type: "saving" });
    try {
      if (aws) {
        if (!eventId) throw new Error("No event is selected.");
        const saved = await putVenue(api.request, eventId, venueId, state.venue, serverVersion === null ? 1 : serverVersion + 1);
        setServerVersion(saved.geometryVersion);
        rawDispatch({ type: "saved", venue: saved });
      } else {
        rawDispatch({ type: "saved", venue: await venueService.saveVenue(state.venue) });
      }
    } catch (error) {
      rawDispatch({ type: "failed", error: error instanceof Error ? error.message : String(error) });
    }
  }, [state.venue, state.saveState, aws, eventId, venueId, serverVersion, api.request]);

  const value = useMemo(
    () => ({
      ...state, dispatch, save, serviceMode: aws ? ("live" as const) : venueService.mode, savedOnServer: !aws || serverVersion !== null, missing, startVenue,
      frozenReason: aws ? frozenReason : null, setFrozenReason,
    }),
    [state, dispatch, save, aws, serverVersion, missing, startVenue, frozenReason],
  );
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
