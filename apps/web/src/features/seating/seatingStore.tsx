import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { SeatingConstraint } from "../../domain/constraint";
import { useGuestStore } from "../guests/guestStore";
import { useVenueStore } from "../venue/venueStore";
import { useApiTarget, type ApiMode } from "../../lib/apiTarget";
import { useEventContext } from "../../lib/eventContext";
import {
  buildOptimizationRequest,
  runOptimization,
  type OptimizationMode,
  type OptimizationPhase,
  type OptimizationResult,
  type SeatingAssignment,
} from "./optimizerClient";

export type OptimizationUiStatus = "idle" | "submitting" | "running" | "completed" | "error";

/** Result of a manual edit: null when it worked, otherwise a sentence to show the user. */
export type EditOutcome = string | null;

interface SeatingOptimizationStore {
  result: OptimizationResult | null;
  /** Which API produced the current proposal. */
  resultSource: ApiMode | null;
  status: OptimizationUiStatus;
  error: string | null;
  mode: OptimizationMode;
  /** Guest list or venue changed since the proposal was generated. */
  isStale: boolean;
  /** Seating rules changed since the proposal was generated. */
  constraintsChanged: boolean;
  /** Guests moved by hand since the last optimizer run. */
  manualGuestIds: ReadonlySet<string>;
  constraints: SeatingConstraint[];
  setMode: (mode: OptimizationMode) => void;
  generate: () => Promise<void>;
  clearResult: () => void;
  /** Replace the current proposal, for example when rolling back to a saved revision. */
  restoreAssignments: (assignments: SeatingAssignment[]) => void;
  saveConstraint: (constraint: SeatingConstraint) => void;
  removeConstraint: (id: string) => void;
  moveGuest: (guestId: string, tableId: string) => EditOutcome;
  swapGuests: (a: string, b: string) => EditOutcome;
  unassignGuest: (guestId: string) => EditOutcome;
  setLocked: (guestIds: string[], locked: boolean) => void;
}

const SeatingOptimizationContext = createContext<SeatingOptimizationStore | null>(null);

// Browser-only mock persistence, like the guest and venue stores. Not the live API.
const PLAN_KEY_BASE = "shaadise.web.seating.v1";
/** Local mode keeps the original key; each AWS event gets its own stored proposal. */
const planKey = (eventId: string, aws: boolean) => (aws ? `${PLAN_KEY_BASE}.${eventId}` : PLAN_KEY_BASE);
const CONSTRAINTS_KEY = "shaadise.web.constraints.v1";

interface StoredPlan {
  result: OptimizationResult;
  inputHash: string;
  constraintsHash: string;
  manualGuestIds: string[];
  source?: ApiMode;
}

/** FNV-1a: a short fingerprint so a stored proposal can tell whether its inputs changed. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

export function SeatingOptimizationProvider({ children }: { children: ReactNode }) {
  const { venue } = useVenueStore();
  const { guests, state: guestState } = useGuestStore();
  const api = useApiTarget();
  const { event, source } = useEventContext();
  if (!event) throw new Error("SeatingOptimizationProvider needs a selected event");
  const eventId = event.eventId;
  const PLAN_KEY = planKey(eventId, source === "aws");
  const [stored] = useState(() => {
    const plan = readJson<StoredPlan>(PLAN_KEY);
    return plan && plan.result.eventId === eventId ? plan : null;
  });
  const [result, setResult] = useState<OptimizationResult | null>(stored?.result ?? null);
  const [resultInputHash, setResultInputHash] = useState<string | null>(stored?.inputHash ?? null);
  const [resultConstraintsHash, setResultConstraintsHash] = useState<string | null>(stored?.constraintsHash ?? null);
  const [resultSource, setResultSource] = useState<ApiMode | null>(stored ? (stored.source ?? "local") : null);
  const [manualGuestIds, setManualGuestIds] = useState<ReadonlySet<string>>(() => new Set(stored?.manualGuestIds ?? []));
  const [constraints, setConstraints] = useState<SeatingConstraint[]>(() => readJson<SeatingConstraint[]>(CONSTRAINTS_KEY) ?? []);
  const [status, setStatus] = useState<OptimizationUiStatus>(stored ? "completed" : "idle");
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<OptimizationMode>("mixed");

  const inputHash = useMemo(() => (venue ? fingerprint(JSON.stringify({ eventId, venue, guests, mode })) : ""), [eventId, venue, guests, mode]);
  const constraintsHash = useMemo(() => fingerprint(JSON.stringify(constraints)), [constraints]);
  // Wait for the venue and guests to load before judging staleness, so a reload does not flash "stale".
  const loaded = venue !== null && guestState !== "loading";
  const isStale = result !== null && loaded && resultInputHash !== inputHash;
  const constraintsChanged = result !== null && resultConstraintsHash !== constraintsHash;

  useEffect(() => {
    if (result && resultInputHash && resultConstraintsHash) {
      const plan: StoredPlan = { result, inputHash: resultInputHash, constraintsHash: resultConstraintsHash, manualGuestIds: [...manualGuestIds], source: resultSource ?? "local" };
      localStorage.setItem(PLAN_KEY, JSON.stringify(plan));
    } else {
      localStorage.removeItem(PLAN_KEY);
    }
  }, [result, resultInputHash, resultConstraintsHash, manualGuestIds, resultSource, PLAN_KEY]);

  useEffect(() => {
    localStorage.setItem(CONSTRAINTS_KEY, JSON.stringify(constraints));
  }, [constraints]);

  const generate = useCallback(async () => {
    if (!venue) { setError("Load a venue before generating seating."); setStatus("error"); return; }
    if (!guests.some((guest) => guest.status === "active")) { setError("Import at least one attending guest before generating seating."); setStatus("error"); return; }
    if (venue.tables.length === 0) { setError("Add at least one table to the venue before generating seating."); setStatus("error"); return; }
    setError(null); setStatus("submitting");
    try {
      // The event (and in AWS mode its venue) comes from the shared event context; nothing is created here.
      const request = buildOptimizationRequest({ eventId, venue, guests, mode, constraints, existingAssignments: result?.assignments ?? [] });
      const nextResult = await runOptimization(request, api.request, (phase: OptimizationPhase) => setStatus(phase === "accepted" ? "submitting" : "running"));
      setResult({ ...nextResult, eventId });
      setResultSource(api.mode);
      setResultInputHash(inputHash);
      setResultConstraintsHash(constraintsHash);
      setManualGuestIds(new Set());
      setStatus("completed");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The seating optimizer could not complete this run.");
      setStatus("error");
    }
  }, [venue, guests, eventId, mode, constraints, result, inputHash, constraintsHash, api]);

  const clearResult = useCallback(() => {
    setResult(null); setResultInputHash(null); setResultConstraintsHash(null); setManualGuestIds(new Set()); setStatus("idle"); setError(null);
  }, []);

  const restoreAssignments = useCallback((assignments: SeatingAssignment[]) => {
    const base: OptimizationResult = result ?? {
      schemaVersion: "1.0", optimizationRunId: crypto.randomUUID(), eventId, status: "completed", assignments: [],
      violations: [], explanations: [], changedGuestIds: [], generatedAt: new Date().toISOString(),
    };
    setResult({ ...base, assignments: assignments.map((a) => ({ ...a })), violations: [], explanations: ["Restored from a saved revision. Generate again to re-check it against the optimizer."], changedGuestIds: [] });
    setResultInputHash(inputHash); setResultConstraintsHash(constraintsHash); setManualGuestIds(new Set()); setStatus("completed"); setError(null);
  }, [result, eventId, inputHash, constraintsHash]);

  const saveConstraint = useCallback((constraint: SeatingConstraint) => {
    setConstraints((list) => (list.some((c) => c.id === constraint.id) ? list.map((c) => (c.id === constraint.id ? constraint : c)) : [...list, constraint]));
  }, []);
  const removeConstraint = useCallback((id: string) => setConstraints((list) => list.filter((c) => c.id !== id)), []);

  // ---- Manual edits. They change the proposal in place; they never create locks on their own. ----

  const applyEdit = useCallback((next: SeatingAssignment[], touched: string[]) => {
    setResult((current) => (current ? { ...current, assignments: next } : current));
    setManualGuestIds((ids) => new Set([...ids, ...touched]));
  }, []);

  const freeChairId = useCallback((assignments: SeatingAssignment[], tableId: string): string | undefined => {
    const table = venue?.tables.find((t) => t.id === tableId);
    if (!table) return undefined;
    const used = new Set(assignments.filter((a) => a.tableId === tableId && a.chairId).map((a) => a.chairId));
    return table.chairs.find((chair) => !used.has(chair.id))?.id;
  }, [venue]);

  const moveGuest = useCallback((guestId: string, tableId: string): EditOutcome => {
    if (!result || !venue) return "Generate a seating proposal first.";
    const table = venue.tables.find((t) => t.id === tableId);
    if (!table) return "That table no longer exists.";
    const current = result.assignments.find((a) => a.guestId === guestId);
    if (current?.locked) return "This guest is locked. Unlock them before moving.";
    if (current?.tableId === tableId) return null;
    const others = result.assignments.filter((a) => a.guestId !== guestId);
    if (others.filter((a) => a.tableId === tableId).length >= table.capacity) return `${table.label} is full. Drop the guest on someone at that table to swap places instead.`;
    const chairId = freeChairId(others, tableId);
    const moved: SeatingAssignment = { guestId, tableId, ...(chairId ? { chairId } : {}), locked: false, source: "manual" };
    applyEdit([...others, moved], [guestId]);
    return null;
  }, [result, venue, freeChairId, applyEdit]);

  const swapGuests = useCallback((a: string, b: string): EditOutcome => {
    if (!result) return "Generate a seating proposal first.";
    if (a === b) return null;
    const first = result.assignments.find((x) => x.guestId === a);
    const second = result.assignments.find((x) => x.guestId === b);
    if (first?.locked || second?.locked) return "One of these guests is locked. Unlock them before swapping.";
    if (!second) return "That guest has no seat yet. Drop onto a table to seat them.";
    if (!first) {
      // Unseated guest takes the seated guest's place; the seated guest becomes unseated.
      applyEdit(result.assignments.map((x) => (x.guestId === b ? { ...x, guestId: a, locked: false, source: "manual" as const } : x)), [a, b]);
      return null;
    }
    applyEdit(
      result.assignments.map((x) => {
        if (x.guestId === a) return { guestId: a, tableId: second.tableId, ...(second.chairId ? { chairId: second.chairId } : {}), locked: false, source: "manual" as const };
        if (x.guestId === b) return { guestId: b, tableId: first.tableId, ...(first.chairId ? { chairId: first.chairId } : {}), locked: false, source: "manual" as const };
        return x;
      }),
      [a, b],
    );
    return null;
  }, [result, applyEdit]);

  const unassignGuest = useCallback((guestId: string): EditOutcome => {
    if (!result) return null;
    const current = result.assignments.find((a) => a.guestId === guestId);
    if (!current) return null;
    if (current.locked) return "This guest is locked. Unlock them first.";
    applyEdit(result.assignments.filter((a) => a.guestId !== guestId), [guestId]);
    return null;
  }, [result, applyEdit]);

  const setLocked = useCallback((guestIds: string[], locked: boolean) => {
    const ids = new Set(guestIds);
    setResult((current) => (current ? { ...current, assignments: current.assignments.map((a) => (ids.has(a.guestId) ? { ...a, locked } : a)) } : current));
  }, []);

  const value = useMemo(
    () => ({
      result, resultSource, status, error, mode, isStale, constraintsChanged, manualGuestIds, constraints,
      setMode, generate, clearResult, restoreAssignments, saveConstraint, removeConstraint, moveGuest, swapGuests, unassignGuest, setLocked,
    }),
    [result, resultSource, status, error, mode, isStale, constraintsChanged, manualGuestIds, constraints, generate, clearResult, restoreAssignments, saveConstraint, removeConstraint, moveGuest, swapGuests, unassignGuest, setLocked],
  );
  return <SeatingOptimizationContext.Provider value={value}>{children}</SeatingOptimizationContext.Provider>;
}

export function useSeatingOptimization(): SeatingOptimizationStore {
  const store = useContext(SeatingOptimizationContext);
  if (!store) throw new Error("useSeatingOptimization must be used inside <SeatingOptimizationProvider>");
  return store;
}
