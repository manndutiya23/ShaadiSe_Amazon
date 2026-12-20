import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SeatingConstraint } from "../../domain/constraint";
import { useGuestStore } from "../guests/guestStore";
import { useVenueStore } from "../venue/venueStore";
import { useApiTarget, type ApiMode } from "../../lib/apiTarget";
import { useEventContext } from "../../lib/eventContext";
import type { ApiSend } from "../../lib/awsEventApi";
import {
  createConstraint,
  createDraft,
  getDraft,
  getPublishedSeating,
  listConstraints,
  MAX_OPERATIONS,
  patchAssignments,
  updateConstraint,
  type AssignmentOperation,
  type DraftState,
  type ServerRevision,
} from "../../lib/awsSeatingApi";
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
  /** AWS mode: the event's active draft revision on the API, or null when there is none. */
  draft: ServerRevision | null;
  /** AWS mode: the plan shown is the published revision with this number (no draft yet). */
  publishedRevisionNumber: number | null;
  /** AWS mode: a load or save to the API is in progress. */
  syncing: boolean;
  /** AWS mode: the last problem saving rules or seating to the API. */
  syncError: string | null;
  setMode: (mode: OptimizationMode) => void;
  generate: () => Promise<void>;
  clearResult: () => void;
  /** Replace the current proposal, for example when rolling back to a saved revision (local mode). */
  restoreAssignments: (assignments: SeatingAssignment[]) => void;
  /** AWS mode: show a draft the API returned (for example after a rollback) without another request. */
  adoptDraft: (state: DraftState) => void;
  /** AWS mode: the draft revision changed status or version (review, reopen). */
  setDraftRevision: (revision: ServerRevision | null) => void;
  /** AWS mode: load the rules, draft and published plan from the API again. */
  reload: () => Promise<void>;
  saveConstraint: (constraint: SeatingConstraint) => Promise<void>;
  removeConstraint: (id: string) => Promise<void>;
  moveGuest: (guestId: string, tableId: string) => EditOutcome;
  swapGuests: (a: string, b: string) => EditOutcome;
  unassignGuest: (guestId: string) => EditOutcome;
  setLocked: (guestIds: string[], locked: boolean) => void;
}

const SeatingOptimizationContext = createContext<SeatingOptimizationStore | null>(null);

// Local mode keeps the plan and rules in this browser only. In AWS mode the API holds the draft
// and the rules; the browser keeps only the last run's notes and change markers for that draft.
const PLAN_KEY_BASE = "shaadise.web.seating.v1";
const planKey = (eventId: string, aws: boolean) => (aws ? `${PLAN_KEY_BASE}.${eventId}` : PLAN_KEY_BASE);
const CONSTRAINTS_KEY = "shaadise.web.constraints.v1";

interface StoredPlan {
  result: OptimizationResult;
  inputHash: string;
  constraintsHash: string;
  manualGuestIds: string[];
  source?: ApiMode;
  /** AWS mode: the API draft these notes belong to. */
  draftId?: string;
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

const messageOf = (caught: unknown, fallback: string) => (caught instanceof Error ? caught.message : fallback);

export function SeatingOptimizationProvider({ children }: { children: ReactNode }) {
  const { venue, saveState: venueSaveState, savedOnServer: venueSaved, setFrozenReason } = useVenueStore();
  const { guests, state: guestState } = useGuestStore();
  const api = useApiTarget();
  const { event, source } = useEventContext();
  if (!event) throw new Error("SeatingOptimizationProvider needs a selected event");
  const eventId = event.eventId;
  const aws = source === "aws";
  const PLAN_KEY = planKey(eventId, aws);

  // The latest request function, without making every callback depend on token refreshes.
  const requestRef = useRef(api.request);
  requestRef.current = api.request;
  const send: ApiSend = useCallback((path, init) => requestRef.current(path, init), []);

  const [stored] = useState(() => {
    if (aws) return null; // AWS mode waits for the API.
    const plan = readJson<StoredPlan>(PLAN_KEY);
    return plan && plan.result.eventId === eventId ? plan : null;
  });
  const [result, setResult] = useState<OptimizationResult | null>(stored?.result ?? null);
  const [resultInputHash, setResultInputHash] = useState<string | null>(stored?.inputHash ?? null);
  const [resultConstraintsHash, setResultConstraintsHash] = useState<string | null>(stored?.constraintsHash ?? null);
  const [resultSource, setResultSource] = useState<ApiMode | null>(stored ? (stored.source ?? "local") : null);
  const [manualGuestIds, setManualGuestIds] = useState<ReadonlySet<string>>(() => new Set(stored?.manualGuestIds ?? []));
  const [constraints, setConstraints] = useState<SeatingConstraint[]>(() => (aws ? [] : readJson<SeatingConstraint[]>(CONSTRAINTS_KEY) ?? []));
  const [status, setStatus] = useState<OptimizationUiStatus>(stored ? "completed" : "idle");
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<OptimizationMode>("mixed");

  // ---- AWS state ----
  const [draft, setDraft] = useState<ServerRevision | null>(null);
  const draftRef = useRef<ServerRevision | null>(null);
  const [publishedRevisionNumber, setPublishedRevisionNumber] = useState<number | null>(null);
  const [apiLoaded, setApiLoaded] = useState(!aws);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  /** The loaded plan has no recorded inputs: treat the guests, venue and rules at load time as its basis. */
  const [baselinePending, setBaselinePending] = useState(false);
  const serverConstraintIds = useRef(new Set<string>());
  const queue = useRef<Promise<void>>(Promise.resolve());

  const putDraft = useCallback((revision: ServerRevision | null) => {
    draftRef.current = revision;
    setDraft(revision);
  }, []);

  const inputHash = useMemo(() => (venue ? fingerprint(JSON.stringify({ eventId, venue, guests, mode })) : ""), [eventId, venue, guests, mode]);
  const constraintsHash = useMemo(() => fingerprint(JSON.stringify(constraints)), [constraints]);
  // Wait for the venue and guests to load before judging staleness, so a reload does not flash "stale".
  const loaded = venue !== null && guestState !== "loading";
  const isStale = result !== null && loaded && resultInputHash !== null && resultInputHash !== inputHash;
  const constraintsChanged = result !== null && resultConstraintsHash !== null && resultConstraintsHash !== constraintsHash;

  useEffect(() => {
    if (!baselinePending || !loaded || !apiLoaded) return;
    setResultInputHash(inputHash);
    setResultConstraintsHash(constraintsHash);
    setBaselinePending(false);
  }, [baselinePending, loaded, apiLoaded, inputHash, constraintsHash]);

  // Persist. AWS mode stores only notes for the current draft, and only after the API has answered.
  useEffect(() => {
    if (!apiLoaded) return;
    if (result && resultInputHash && resultConstraintsHash && (!aws || draft)) {
      const plan: StoredPlan = {
        result, inputHash: resultInputHash, constraintsHash: resultConstraintsHash, manualGuestIds: [...manualGuestIds],
        source: resultSource ?? "local", ...(aws && draft ? { draftId: draft.id } : {}),
      };
      localStorage.setItem(PLAN_KEY, JSON.stringify(plan));
    } else if (!aws || !result) {
      localStorage.removeItem(PLAN_KEY);
    }
  }, [apiLoaded, aws, draft, result, resultInputHash, resultConstraintsHash, manualGuestIds, resultSource, PLAN_KEY]);

  useEffect(() => {
    if (!aws) localStorage.setItem(CONSTRAINTS_KEY, JSON.stringify(constraints));
  }, [aws, constraints]);

  /** Shows a draft from the API, keeping this browser's run notes when they belong to the same draft. */
  const showDraft = useCallback((state: DraftState) => {
    putDraft(state.draft);
    if (!state.draft) return;
    const notes = readJson<StoredPlan>(PLAN_KEY);
    const same = notes?.draftId === state.draft.id ? notes : null;
    setResult({
      schemaVersion: "1.0", optimizationRunId: state.draft.sourceOptimizationRunId ?? same?.result.optimizationRunId ?? state.draft.id, eventId,
      status: "completed", violations: same?.result.violations ?? [], explanations: same?.result.explanations ?? [], changedGuestIds: [],
      ...(same?.result.metrics ? { metrics: same.result.metrics } : {}), generatedAt: same?.result.generatedAt ?? state.draft.createdAt,
      assignments: state.assignments,
    });
    setResultSource("aws");
    setPublishedRevisionNumber(null);
    if (same) {
      setResultInputHash(same.inputHash); setResultConstraintsHash(same.constraintsHash); setManualGuestIds(new Set(same.manualGuestIds));
    } else {
      setResultInputHash(null); setResultConstraintsHash(null); setManualGuestIds(new Set()); setBaselinePending(true);
    }
    setStatus("completed");
  }, [putDraft, PLAN_KEY, eventId]);

  const reload = useCallback(async () => {
    if (!aws) return;
    setSyncing(true);
    try {
      const [rules, state] = await Promise.all([listConstraints(send, eventId), getDraft(send, eventId)]);
      serverConstraintIds.current = new Set(rules.map((rule) => rule.id));
      setConstraints(rules.filter((rule) => rule.status !== "rejected"));
      if (state.draft) {
        showDraft(state);
      } else {
        putDraft(null);
        // No draft: show the published plan, if any. The first edit starts a new draft from it.
        const published = await getPublishedSeating(send, eventId);
        setManualGuestIds(new Set());
        if (published) {
          setResult({
            schemaVersion: "1.0", optimizationRunId: published.revisionId, eventId, status: "completed", assignments: published.assignments,
            violations: [], explanations: [], changedGuestIds: [], generatedAt: new Date().toISOString(),
          });
          setResultSource("aws"); setPublishedRevisionNumber(published.revisionNumber);
          setResultInputHash(null); setResultConstraintsHash(null); setBaselinePending(true); setStatus("completed");
        } else {
          setResult(null); setPublishedRevisionNumber(null); setResultInputHash(null); setResultConstraintsHash(null); setStatus("idle");
        }
      }
      setSyncError(null);
    } catch (caught) {
      setSyncError(messageOf(caught, "Could not load the seating plan from the AWS API."));
    } finally {
      setSyncing(false);
      setApiLoaded(true);
    }
  }, [aws, send, eventId, showDraft, putDraft]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // AWS mode: once a draft or published plan exists, the venue layout is frozen (demo decision;
  // see services/optimizer/STALE_VENUE_GEOMETRY.md). Nothing is deleted or rearranged.
  const hasSeating = draft !== null || publishedRevisionNumber !== null;
  useEffect(() => {
    if (!aws) { setFrozenReason(null); return; }
    if (!apiLoaded) { setFrozenReason("Checking whether this event already has seating…"); return; }
    setFrozenReason(hasSeating
      ? "This event already has a seating plan, so its venue is locked. Changing tables or objects now could invalidate the saved seating. To use a different venue, create a new event and set up its venue before generating seating."
      : null);
  }, [aws, apiLoaded, hasSeating, setFrozenReason]);

  const generate = useCallback(async () => {
    if (!venue) { setError("Load a venue before generating seating."); setStatus("error"); return; }
    if (!guests.some((guest) => guest.status === "active")) { setError("Import at least one attending guest before generating seating."); setStatus("error"); return; }
    if (venue.tables.length === 0) { setError("Add at least one table to the venue before generating seating."); setStatus("error"); return; }
    if (aws && (venueSaveState === "unsaved" || !venueSaved)) { setError("Save the venue layout first, so the optimizer uses the layout stored on the AWS API."); setStatus("error"); return; }
    if (aws && draftRef.current?.status === "publishing") { setError("This plan is being published. Wait for publication to finish, then try again."); setStatus("error"); return; }
    setError(null); setStatus("submitting");
    try {
      // The event (and in AWS mode its venue) comes from the shared event context; nothing is created here.
      // In AWS mode the API rebuilds existing assignments and locks from the saved draft itself.
      const request = buildOptimizationRequest({ eventId, venue, guests, mode, constraints, existingAssignments: result?.assignments ?? [] });
      const nextResult = await runOptimization(request, send, (phase: OptimizationPhase) => setStatus(phase === "accepted" ? "submitting" : "running"));
      if (aws) {
        if (nextResult.status !== "completed") {
          const unmet = nextResult.violations.filter((v) => v.severity === "error").length;
          throw new Error(`The optimizer marked this run ${nextResult.status}${unmet ? ` with ${unmet} unmet “must” rule(s)` : ""}, so the saved draft was not changed. Relax a rule or change the venue, then generate again.`);
        }
        await queue.current; // let pending manual edits finish first
        const saved = await createDraft(send, eventId, nextResult.optimizationRunId, draftRef.current);
        putDraft(saved.draft);
        setPublishedRevisionNumber(null);
        setResult({ ...nextResult, eventId, assignments: saved.assignments });
      } else {
        setResult({ ...nextResult, eventId });
      }
      setResultSource(api.mode);
      setResultInputHash(inputHash);
      setResultConstraintsHash(constraintsHash);
      setManualGuestIds(new Set());
      setBaselinePending(false);
      setSyncError(null);
      setStatus("completed");
    } catch (caught) {
      setError(messageOf(caught, "The seating optimizer could not complete this run."));
      setStatus("error");
    }
  }, [venue, guests, eventId, mode, constraints, result, inputHash, constraintsHash, api.mode, aws, send, putDraft, venueSaveState, venueSaved]);

  const clearResult = useCallback(() => {
    if (aws) return; // The API draft is the plan; generating again replaces it.
    setResult(null); setResultInputHash(null); setResultConstraintsHash(null); setManualGuestIds(new Set()); setStatus("idle"); setError(null);
  }, [aws]);

  const restoreAssignments = useCallback((assignments: SeatingAssignment[]) => {
    const base: OptimizationResult = result ?? {
      schemaVersion: "1.0", optimizationRunId: crypto.randomUUID(), eventId, status: "completed", assignments: [],
      violations: [], explanations: [], changedGuestIds: [], generatedAt: new Date().toISOString(),
    };
    setResult({ ...base, assignments: assignments.map((a) => ({ ...a })), violations: [], explanations: ["Restored from a saved revision. Generate again to re-check it against the optimizer."], changedGuestIds: [] });
    setResultInputHash(inputHash); setResultConstraintsHash(constraintsHash); setManualGuestIds(new Set()); setStatus("completed"); setError(null);
  }, [result, eventId, inputHash, constraintsHash]);

  const adoptDraft = useCallback((state: DraftState) => {
    showDraft(state);
    setError(null);
  }, [showDraft]);

  // ---- Seating rules ----

  const saveConstraint = useCallback(async (constraint: SeatingConstraint) => {
    const upsert = (next: SeatingConstraint, replaceId = next.id) =>
      setConstraints((list) => (list.some((c) => c.id === replaceId) ? list.map((c) => (c.id === replaceId ? next : c)) : [...list, next]));
    upsert(constraint);
    if (!aws) return;
    try {
      const saved = serverConstraintIds.current.has(constraint.id)
        ? await updateConstraint(send, eventId, constraint)
        : await createConstraint(send, eventId, constraint);
      serverConstraintIds.current.add(saved.id);
      upsert(saved, constraint.id); // a new rule gets its ID from the API
      setSyncError(null);
    } catch (caught) {
      setSyncError(`${messageOf(caught, "Could not save the seating rule.")} The rules were reloaded from the API.`);
      void reload();
    }
  }, [aws, send, eventId, reload]);

  const removeConstraint = useCallback(async (id: string) => {
    const existing = constraints.find((c) => c.id === id);
    setConstraints((list) => list.filter((c) => c.id !== id));
    if (!aws || !existing || !serverConstraintIds.current.has(id)) return;
    try {
      // The API has no delete for rules; a rejected rule is ignored by the optimizer and by review.
      await updateConstraint(send, eventId, { ...existing, status: "rejected" });
      setSyncError(null);
    } catch (caught) {
      setSyncError(`${messageOf(caught, "Could not delete the seating rule.")} The rules were reloaded from the API.`);
      void reload();
    }
  }, [aws, constraints, send, eventId, reload]);

  // ---- Manual edits. They change the proposal in place; they never create locks on their own. ----

  /** AWS mode: why the plan cannot be edited right now, or null. */
  const awsEditBlock = useCallback((): string | null => {
    if (!aws) return null;
    const current = draftRef.current;
    if (current?.status === "review") return "This plan is in review. Send it back to draft on the Guest experience page before editing.";
    if (current?.status === "publishing") return "This plan is being published. Wait for it to finish before editing.";
    return null;
  }, [aws]);

  /** AWS mode: saves edits in order. Without a draft, the API first starts one from the published plan. */
  const pushOps = useCallback((operations: AssignmentOperation[]) => {
    if (!aws || operations.length === 0) return;
    queue.current = queue.current.then(async () => {
      setSyncing(true);
      try {
        if (!draftRef.current) {
          const created = await createDraft(send, eventId, null, null);
          putDraft(created.draft);
          setPublishedRevisionNumber(null);
        }
        for (let i = 0; i < operations.length; i += MAX_OPERATIONS) {
          const current = draftRef.current;
          if (!current) return;
          const saved = await patchAssignments(send, eventId, current, operations.slice(i, i + MAX_OPERATIONS));
          putDraft(saved.draft);
          // The API picks chairs and is the source of truth for the saved plan.
          setResult((r) => (r ? { ...r, assignments: saved.assignments } : r));
        }
        setSyncError(null);
      } catch (caught) {
        setSyncError(`${messageOf(caught, "Could not save the seating change.")} The plan was reloaded from the API.`);
        await reload();
      } finally {
        setSyncing(false);
      }
    });
  }, [aws, send, eventId, putDraft, reload]);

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
    const blocked = awsEditBlock();
    if (blocked) return blocked;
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
    pushOps([{ type: "move_guest", guestId, targetTableId: tableId }]);
    return null;
  }, [result, venue, awsEditBlock, freeChairId, applyEdit, pushOps]);

  const swapGuests = useCallback((a: string, b: string): EditOutcome => {
    if (!result) return "Generate a seating proposal first.";
    if (a === b) return null;
    const blocked = awsEditBlock();
    if (blocked) return blocked;
    const first = result.assignments.find((x) => x.guestId === a);
    const second = result.assignments.find((x) => x.guestId === b);
    if (first?.locked || second?.locked) return "One of these guests is locked. Unlock them before swapping.";
    if (!second) return "That guest has no seat yet. Drop onto a table to seat them.";
    if (!first) {
      // Unseated guest takes the seated guest's place; the seated guest becomes unseated.
      applyEdit(result.assignments.map((x) => (x.guestId === b ? { ...x, guestId: a, locked: false, source: "manual" as const } : x)), [a, b]);
      pushOps([{ type: "unassign_guest", guestId: b }, { type: "move_guest", guestId: a, targetTableId: second.tableId }]);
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
    pushOps([{ type: "swap_guests", guestIdA: a, guestIdB: b }]);
    return null;
  }, [result, awsEditBlock, applyEdit, pushOps]);

  const unassignGuest = useCallback((guestId: string): EditOutcome => {
    if (!result) return null;
    const blocked = awsEditBlock();
    if (blocked) return blocked;
    const current = result.assignments.find((a) => a.guestId === guestId);
    if (!current) return null;
    if (current.locked) return "This guest is locked. Unlock them first.";
    applyEdit(result.assignments.filter((a) => a.guestId !== guestId), [guestId]);
    pushOps([{ type: "unassign_guest", guestId }]);
    return null;
  }, [result, awsEditBlock, applyEdit, pushOps]);

  const setLocked = useCallback((guestIds: string[], locked: boolean) => {
    const blocked = awsEditBlock();
    if (blocked) { setSyncError(blocked); return; }
    const ids = new Set(guestIds);
    const changed = (result?.assignments ?? []).filter((a) => ids.has(a.guestId) && a.locked !== locked).map((a) => a.guestId);
    setResult((current) => (current ? { ...current, assignments: current.assignments.map((a) => (ids.has(a.guestId) ? { ...a, locked } : a)) } : current));
    pushOps(changed.map((guestId) => ({ type: "set_guest_lock" as const, guestId, locked })));
  }, [result, awsEditBlock, pushOps]);

  const value = useMemo(
    () => ({
      result, resultSource, status, error, mode, isStale, constraintsChanged, manualGuestIds, constraints,
      draft, publishedRevisionNumber, syncing, syncError,
      setMode, generate, clearResult, restoreAssignments, adoptDraft, setDraftRevision: putDraft, reload,
      saveConstraint, removeConstraint, moveGuest, swapGuests, unassignGuest, setLocked,
    }),
    [result, resultSource, status, error, mode, isStale, constraintsChanged, manualGuestIds, constraints, draft, publishedRevisionNumber, syncing, syncError,
      generate, clearResult, restoreAssignments, adoptDraft, putDraft, reload, saveConstraint, removeConstraint, moveGuest, swapGuests, unassignGuest, setLocked],
  );
  return <SeatingOptimizationContext.Provider value={value}>{children}</SeatingOptimizationContext.Provider>;
}

export function useSeatingOptimization(): SeatingOptimizationStore {
  const store = useContext(SeatingOptimizationContext);
  if (!store) throw new Error("useSeatingOptimization must be used inside <SeatingOptimizationProvider>");
  return store;
}
