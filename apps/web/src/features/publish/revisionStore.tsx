import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Guest } from "../../domain/guest";
import type { Venue } from "../../domain/venue";
import { useEventContext } from "../../lib/eventContext";
import { useGuestStore } from "../guests/guestStore";
import type { SeatingAssignment } from "../seating/optimizerClient";
import { pinChairs } from "../seating/previewSeating";
import { useSeatingOptimization } from "../seating/seatingStore";
import { useVenueStore } from "../venue/venueStore";

/** Mirrors packages/contracts/schemas/plan-revision.schema.json. */
export interface PlanRevision {
  id: string;
  eventId: string;
  revisionNumber: number;
  status: "draft" | "review" | "published" | "superseded";
  venueGeometryVersion: number;
  createdByCognitoSub: string;
  createdAt: string;
  publishedAt?: string;
  basedOnRevisionId?: string;
  assignmentCount?: number;
}

/** Only what guest lookup may show: never diet, accessibility or notes. */
export interface LookupGuest {
  id: string;
  fullName: string;
  familyGroupId: string;
  accessCode: string;
}

/** Frozen copy of a revision. Published revisions are never edited; changes make a new revision. */
export interface RevisionSnapshot {
  revisionId: string;
  assignments: SeatingAssignment[];
  venue: Venue;
  guests: LookupGuest[];
}

export interface PublishCheck {
  id: string;
  ok: boolean;
  /** "block" stops review/publication; "warn" is shown but allowed. */
  severity: "block" | "warn";
  message: string;
}

interface StoredState {
  revisions: PlanRevision[];
  snapshots: RevisionSnapshot[];
  accessCodes: Record<string, string>;
  showCompanions: boolean;
}

// Browser-only mock, like the other stores. Guest lookup reads the same key (see lookupData.ts).
export const REVISIONS_KEY = "shaadise.web.revisions.v1";
const OWNER_SUB = "demo-owner";
const MAX_SNAPSHOTS = 12;

function load(): StoredState {
  try {
    const raw = localStorage.getItem(REVISIONS_KEY);
    if (raw) return JSON.parse(raw) as StoredState;
  } catch {
    localStorage.removeItem(REVISIONS_KEY);
  }
  return { revisions: [], snapshots: [], accessCodes: {}, showCompanions: false };
}

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
export function newAccessCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

/** Structural checks plus the optimizer's own verdict. Pure, so it is easy to reason about. */
export function publishChecks(args: {
  venue: Venue | null;
  guests: Guest[];
  assignments: SeatingAssignment[] | null;
  isStale: boolean;
  constraintsChanged: boolean;
  manualEdits: number;
  errorViolations: number;
  resultStatus?: string;
}): PublishCheck[] {
  const { venue, guests, assignments } = args;
  if (!venue || !assignments) return [{ id: "proposal", ok: false, severity: "block", message: "Generate a seating proposal first." }];
  const active = guests.filter((g) => g.status === "active");
  const activeIds = new Set(active.map((g) => g.id));
  const tables = new Map(venue.tables.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const perTable = new Map<string, number>();
  const chairs = new Set<string>();
  let duplicateGuests = 0, missingTables = 0, duplicateChairs = 0, notAttending = 0;
  for (const a of assignments) {
    if (seen.has(a.guestId)) duplicateGuests += 1;
    seen.add(a.guestId);
    if (!activeIds.has(a.guestId)) notAttending += 1;
    if (!tables.has(a.tableId)) missingTables += 1;
    perTable.set(a.tableId, (perTable.get(a.tableId) ?? 0) + 1);
    if (a.chairId) { if (chairs.has(a.chairId)) duplicateChairs += 1; chairs.add(a.chairId); }
  }
  const overCapacity = [...perTable].filter(([id, n]) => (tables.get(id)?.capacity ?? Infinity) < n).map(([id]) => tables.get(id)?.label ?? id);
  const unseated = active.filter((g) => !seen.has(g.id)).length;

  return [
    { id: "fresh", ok: !args.isStale, severity: "block", message: args.isStale ? "The guest list or venue changed after this proposal was made. Re-optimise first." : "Proposal matches the current guest list and venue." },
    { id: "structure", ok: duplicateGuests + missingTables + duplicateChairs === 0, severity: "block", message: duplicateGuests + missingTables + duplicateChairs === 0 ? "Every guest has one seat, at a table that exists." : `${duplicateGuests} guests seated twice, ${missingTables} seats at removed tables, ${duplicateChairs} chairs used twice.` },
    { id: "capacity", ok: overCapacity.length === 0, severity: "block", message: overCapacity.length === 0 ? "No table is over capacity." : `Over capacity: ${overCapacity.join(", ")}.` },
    { id: "optimizer", ok: args.errorViolations === 0 && args.resultStatus !== "infeasible", severity: "block", message: args.errorViolations === 0 && args.resultStatus !== "infeasible" ? "No unmet “must” rules in the last optimizer run." : `The last optimizer run reported ${args.errorViolations} unmet “must” rule(s)${args.resultStatus === "infeasible" ? " and marked the plan infeasible" : ""}. Fix them or change their priority.` },
    { id: "unseated", ok: unseated === 0, severity: "warn", message: unseated === 0 ? "Every attending guest has a seat." : `${unseated} attending guests have no seat and will not find one in lookup.` },
    { id: "cancelled", ok: notAttending === 0, severity: "warn", message: notAttending === 0 ? "No seats are held for cancelled or removed guests." : `${notAttending} seats belong to cancelled or removed guests; they are left out of the published plan.` },
    { id: "manual", ok: args.manualEdits === 0, severity: "warn", message: args.manualEdits === 0 ? "No unchecked manual moves." : `${args.manualEdits} manual moves have not been re-checked by the optimizer.` },
    { id: "rules", ok: !args.constraintsChanged, severity: "warn", message: args.constraintsChanged ? "Seating rules changed after this proposal was made." : "Seating rules match the last run." },
  ];
}

interface RevisionStore {
  revisions: PlanRevision[];
  published: { revision: PlanRevision; snapshot: RevisionSnapshot } | null;
  inReview: { revision: PlanRevision; snapshot: RevisionSnapshot } | null;
  checks: PublishCheck[];
  canSubmit: boolean;
  showCompanions: boolean;
  accessCodes: Record<string, string>;
  snapshotOf: (revisionId: string) => RevisionSnapshot | undefined;
  submitForReview: () => string | null;
  returnToDraft: (revisionId: string) => void;
  publish: (revisionId: string) => string | null;
  rollbackTo: (revisionId: string) => string | null;
  setShowCompanions: (show: boolean) => void;
}

const RevisionContext = createContext<RevisionStore | null>(null);

export function RevisionProvider({ children }: { children: ReactNode }) {
  const { venue } = useVenueStore();
  const { guests } = useGuestStore();
  const eventId = useEventContext().event?.eventId ?? "";
  const { result, isStale, constraintsChanged, manualGuestIds, restoreAssignments } = useSeatingOptimization();
  const [state, setState] = useState<StoredState>(load);

  useEffect(() => {
    localStorage.setItem(REVISIONS_KEY, JSON.stringify(state));
  }, [state]);

  const checks = useMemo(
    () => publishChecks({
      venue, guests, assignments: result?.assignments ?? null, isStale, constraintsChanged, manualEdits: manualGuestIds.size,
      errorViolations: result?.violations.filter((v) => v.severity === "error").length ?? 0, resultStatus: result?.status,
    }),
    [venue, guests, result, isStale, constraintsChanged, manualGuestIds],
  );
  const canSubmit = checks.every((c) => c.ok || c.severity === "warn");

  const eventRevisions = useMemo(() => state.revisions.filter((r) => r.eventId === eventId).sort((a, b) => b.revisionNumber - a.revisionNumber), [state.revisions, eventId]);
  const snapshotOf = useCallback((id: string) => state.snapshots.find((s) => s.revisionId === id), [state.snapshots]);
  const withSnapshot = (status: PlanRevision["status"]) => {
    const revision = eventRevisions.find((r) => r.status === status);
    const snapshot = revision ? snapshotOf(revision.id) : undefined;
    return revision && snapshot ? { revision, snapshot } : null;
  };
  const published = withSnapshot("published");
  const inReview = withSnapshot("review");

  /** Adds a revision; prunes old superseded snapshots but always keeps the revision record. */
  const addRevision = (next: StoredState, revision: PlanRevision, snapshot: RevisionSnapshot): StoredState => {
    const revisions = [...next.revisions, revision];
    let snapshots = [...next.snapshots, snapshot];
    if (snapshots.length > MAX_SNAPSHOTS) {
      const keep = new Set(revisions.filter((r) => r.status !== "superseded").map((r) => r.id));
      const removable = snapshots.filter((s) => !keep.has(s.revisionId));
      const drop = new Set(removable.slice(0, snapshots.length - MAX_SNAPSHOTS).map((s) => s.revisionId));
      snapshots = snapshots.filter((s) => !drop.has(s.revisionId));
    }
    return { ...next, revisions, snapshots };
  };

  const supersede = (revisions: PlanRevision[], status: PlanRevision["status"]) =>
    revisions.map((r) => (r.eventId === eventId && r.status === status ? { ...r, status: "superseded" as const } : r));

  const submitForReview = useCallback((): string | null => {
    if (!venue || !result) return "Generate a seating proposal first.";
    if (!canSubmit) return "Fix the blocking checks first.";
    const activeById = new Map(guests.filter((g) => g.status === "active").map((g) => [g.id, g]));
    // Pin chairs the same way the 3D view does, so lookup and exports show the same seat numbers.
    const assignments = pinChairs(venue, result.assignments.filter((a) => activeById.has(a.guestId)));
    setState((prev) => {
      const accessCodes = { ...prev.accessCodes };
      for (const id of activeById.keys()) if (!accessCodes[id]) accessCodes[id] = newAccessCode();
      const revisionNumber = Math.max(0, ...prev.revisions.filter((r) => r.eventId === eventId).map((r) => r.revisionNumber)) + 1;
      const revision: PlanRevision = {
        id: crypto.randomUUID(), eventId, revisionNumber, status: "review", venueGeometryVersion: venue.geometryVersion,
        createdByCognitoSub: OWNER_SUB, createdAt: new Date().toISOString(), assignmentCount: assignments.length,
        ...(published ? { basedOnRevisionId: published.revision.id } : {}),
      };
      const snapshot: RevisionSnapshot = {
        revisionId: revision.id, assignments, venue: structuredClone(venue),
        guests: [...activeById.values()].map((g) => ({ id: g.id, fullName: g.fullName, familyGroupId: g.familyGroupId, accessCode: accessCodes[g.id] })),
      };
      return addRevision({ ...prev, accessCodes, revisions: supersede(prev.revisions, "review") }, revision, snapshot);
    });
    return null;
  }, [venue, result, canSubmit, guests, eventId, published]); // eslint-disable-line react-hooks/exhaustive-deps

  const returnToDraft = useCallback((revisionId: string) => {
    setState((prev) => ({ ...prev, revisions: prev.revisions.map((r) => (r.id === revisionId && r.status === "review" ? { ...r, status: "superseded" as const } : r)) }));
  }, []);

  const publish = useCallback((revisionId: string): string | null => {
    const target = state.revisions.find((r) => r.id === revisionId);
    if (!target || target.status !== "review") return "Only a revision in review can be published.";
    const now = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      revisions: supersede(prev.revisions, "published").map((r) => (r.id === revisionId ? { ...r, status: "published" as const, publishedAt: now } : r)),
    }));
    return null;
  }, [state.revisions]); // eslint-disable-line react-hooks/exhaustive-deps

  const rollbackTo = useCallback((revisionId: string): string | null => {
    const source = state.revisions.find((r) => r.id === revisionId);
    const snapshot = snapshotOf(revisionId);
    if (!source || !snapshot) return "That revision's seating is no longer stored in this browser.";
    const now = new Date().toISOString();
    setState((prev) => {
      const revisionNumber = Math.max(0, ...prev.revisions.filter((r) => r.eventId === eventId).map((r) => r.revisionNumber)) + 1;
      const revision: PlanRevision = {
        id: crypto.randomUUID(), eventId, revisionNumber, status: "published", venueGeometryVersion: snapshot.venue.geometryVersion,
        createdByCognitoSub: OWNER_SUB, createdAt: now, publishedAt: now, basedOnRevisionId: source.id, assignmentCount: snapshot.assignments.length,
      };
      const copy = structuredClone(snapshot);
      return addRevision({ ...prev, revisions: supersede(prev.revisions, "published") }, revision, { ...copy, assignments: pinChairs(copy.venue, copy.assignments), revisionId: revision.id });
    });
    // The planner continues from the restored seating too.
    restoreAssignments(snapshot.assignments);
    return null;
  }, [state.revisions, snapshotOf, eventId, restoreAssignments]); // eslint-disable-line react-hooks/exhaustive-deps

  const setShowCompanions = useCallback((show: boolean) => setState((prev) => ({ ...prev, showCompanions: show })), []);

  const value: RevisionStore = {
    revisions: eventRevisions, published, inReview, checks, canSubmit, showCompanions: state.showCompanions, accessCodes: state.accessCodes,
    snapshotOf, submitForReview, returnToDraft, publish, rollbackTo, setShowCompanions,
  };
  return <RevisionContext.Provider value={value}>{children}</RevisionContext.Provider>;
}

export function useRevisions(): RevisionStore {
  const store = useContext(RevisionContext);
  if (!store) throw new Error("useRevisions must be used inside <RevisionProvider>");
  return store;
}
