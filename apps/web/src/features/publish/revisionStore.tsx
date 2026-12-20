import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Guest } from "../../domain/guest";
import type { Venue } from "../../domain/venue";
import { useApiTarget } from "../../lib/apiTarget";
import type { ApiSend } from "../../lib/awsEventApi";
import {
  getPublishedSeating,
  getRevisionAssignments,
  listRevisions,
  publishDraft,
  reopenDraft,
  rollbackToRevision,
  validateDraft,
  type ServerRevision,
  type ValidationReport,
} from "../../lib/awsSeatingApi";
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
  /** "publishing" and "abandoned" only come from the AWS API. */
  status: "draft" | "review" | "publishing" | "published" | "superseded" | "abandoned";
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
  /** Each returns null when it worked, otherwise a sentence to show the user. */
  submitForReview: () => Promise<string | null>;
  returnToDraft: (revisionId: string) => Promise<string | null>;
  /** AWS mode: warnings in the API review must be acknowledged explicitly by the owner. */
  publish: (revisionId: string, acknowledgeWarnings?: boolean) => Promise<string | null>;
  rollbackTo: (revisionId: string) => Promise<string | null>;
  canRollback: (revisionId: string) => boolean;
  setShowCompanions: (show: boolean) => void;
  /** AWS mode: the API's last review report for the active draft. */
  reviewReport: ValidationReport | null;
  /** AWS mode: the active draft on the API (draft, review or publishing). */
  activeDraft: PlanRevision | null;
  /** AWS mode: a review, publish or history request is in progress. */
  busy: boolean;
  /** AWS mode: the revision history could not be loaded. */
  historyError: string | null;
}

const RevisionContext = createContext<RevisionStore | null>(null);

export function RevisionProvider({ children }: { children: ReactNode }) {
  const { venue } = useVenueStore();
  const { guests } = useGuestStore();
  const { event, source } = useEventContext();
  const eventId = event?.eventId ?? "";
  const aws = source === "aws";
  const isOwner = event?.role === "owner";
  const seating = useSeatingOptimization();
  const { result, isStale, constraintsChanged, manualGuestIds, restoreAssignments } = seating;
  const [state, setState] = useState<StoredState>(load);

  useEffect(() => {
    if (!aws) localStorage.setItem(REVISIONS_KEY, JSON.stringify(state));
  }, [aws, state]);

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

  const aws_ = useAwsRevisions({ enabled: aws, isOwner, eventId, venue, guests, seating });

  const localValue: RevisionStore = {
    revisions: eventRevisions, published, inReview, checks, canSubmit, showCompanions: state.showCompanions, accessCodes: state.accessCodes,
    snapshotOf,
    submitForReview: async () => submitForReview(),
    returnToDraft: async (id) => { returnToDraft(id); return null; },
    publish: async (id) => publish(id),
    rollbackTo: async (id) => rollbackTo(id),
    canRollback: (id) => { const r = eventRevisions.find((x) => x.id === id); return Boolean(r && r.status === "superseded" && r.publishedAt && snapshotOf(id)); },
    setShowCompanions, reviewReport: null, activeDraft: null, busy: false, historyError: null,
  };
  const value: RevisionStore = aws ? { ...localValue, ...aws_, checks: aws_.checks ?? checks, accessCodes: {}, snapshotOf: () => undefined } : localValue;
  return <RevisionContext.Provider value={value}>{children}</RevisionContext.Provider>;
}

// ---- AWS mode: the API holds the draft, its review, publication and history. ----

function toPlanRevision(r: ServerRevision): PlanRevision {
  return {
    id: r.id, eventId: r.eventId, revisionNumber: r.revisionNumber, status: r.status, venueGeometryVersion: r.venueGeometryVersion,
    createdByCognitoSub: r.createdByCognitoSub, createdAt: r.createdAt, assignmentCount: r.assignmentCount,
    ...(r.publishedAt ? { publishedAt: r.publishedAt } : {}), ...(r.basedOnRevisionId ? { basedOnRevisionId: r.basedOnRevisionId } : {}),
  };
}

/** The API review as checks: one line per kind of issue, blockers first. */
function reportChecks(report: ValidationReport): PublishCheck[] {
  if (report.issues.length === 0) return [{ id: "api-review", ok: true, severity: "block", message: "The API review found no blockers and no warnings." }];
  const grouped = new Map<string, { message: string; severity: "block" | "warn"; count: number }>();
  for (const issue of report.issues) {
    const key = `${issue.severity}:${issue.code}`;
    const entry = grouped.get(key);
    if (entry) entry.count += 1;
    else grouped.set(key, { message: issue.message, severity: issue.severity === "error" ? "block" : "warn", count: 1 });
  }
  return [...grouped.entries()]
    .sort(([, a], [, b]) => (a.severity === b.severity ? 0 : a.severity === "block" ? -1 : 1))
    .map(([id, g]) => ({ id, ok: false, severity: g.severity, message: g.count > 1 ? `${g.message} (${g.count} times)` : g.message }));
}

type AwsRevisionParts = Pick<RevisionStore,
  "revisions" | "published" | "inReview" | "canSubmit" | "submitForReview" | "returnToDraft" | "publish" | "rollbackTo" | "canRollback" |
  "reviewReport" | "activeDraft" | "busy" | "historyError"> & { checks: PublishCheck[] | null };

function useAwsRevisions({ enabled, isOwner, eventId, venue, guests, seating }: {
  enabled: boolean; isOwner: boolean; eventId: string; venue: Venue | null; guests: Guest[]; seating: ReturnType<typeof useSeatingOptimization>;
}): AwsRevisionParts {
  const api = useApiTarget();
  const requestRef = useRef(api.request);
  requestRef.current = api.request;
  const send: ApiSend = useCallback((path, init) => requestRef.current(path, init), []);
  const [history, setHistory] = useState<ServerRevision[]>([]);
  const [publishedPlan, setPublishedPlan] = useState<{ revision: PlanRevision; assignments: SeatingAssignment[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  /** The draft version the API's review report belongs to. Any later edit makes that report out of date. */
  const [reviewedVersion, setReviewedVersion] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled || !eventId) return;
    try {
      if (isOwner) {
        const list = await listRevisions(send, eventId);
        setHistory(list.revisions);
        const current = list.revisions.find((r) => r.id === list.currentPublishedRevisionId);
        setPublishedPlan(current ? { revision: toPlanRevision(current), assignments: await getRevisionAssignments(send, eventId, current.id) } : null);
      } else {
        // Revision history is owner-only; coordinators can still read the published plan.
        const plan = await getPublishedSeating(send, eventId);
        setPublishedPlan(plan ? {
          revision: { id: plan.revisionId, eventId, revisionNumber: plan.revisionNumber, status: "published", venueGeometryVersion: venue?.geometryVersion ?? 0, createdByCognitoSub: "", createdAt: "" },
          assignments: plan.assignments,
        } : null);
      }
      setHistoryError(null);
    } catch (caught) {
      setHistoryError(caught instanceof Error ? caught.message : "Could not load the revision history.");
    }
  }, [enabled, isOwner, send, eventId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void refresh(); }, [refresh]);

  const lookupGuests = useMemo(
    () => guests.filter((g) => g.status === "active").map((g) => ({ id: g.id, fullName: g.fullName, familyGroupId: g.familyGroupId, accessCode: "" })),
    [guests],
  );
  const draft = seating.draft;
  const activeDraft = draft ? toPlanRevision(draft) : null;
  const published = publishedPlan && venue
    ? { revision: publishedPlan.revision, snapshot: { revisionId: publishedPlan.revision.id, assignments: publishedPlan.assignments, venue, guests: lookupGuests } }
    : null;
  const inReview = draft && activeDraft && draft.status === "review" && venue && seating.result
    ? { revision: activeDraft, snapshot: { revisionId: draft.id, assignments: seating.result.assignments, venue, guests: lookupGuests } }
    : null;
  // A reviewed plan cannot be edited, so its report is current; a failed review counts only until the next edit.
  const report = draft?.validationReport && (draft.status !== "draft" || reviewedVersion === draft.version) ? draft.validationReport : null;

  const run = async (work: () => Promise<string | null>): Promise<string | null> => {
    setBusy(true);
    try {
      return await work();
    } catch (caught) {
      return caught instanceof Error ? caught.message : "The AWS API could not complete this step.";
    } finally {
      setBusy(false);
    }
  };

  return {
    revisions: history.filter((r) => r.status !== "abandoned").map(toPlanRevision),
    published,
    inReview,
    checks: report ? reportChecks(report) : null,
    canSubmit: Boolean(draft && draft.status === "draft") && !seating.syncing && !busy,
    reviewReport: report,
    activeDraft,
    busy,
    historyError,
    submitForReview: () => run(async () => {
      if (!draft) return seating.result ? "Change a seat or generate again to start a new draft from the published plan." : "Generate a seating proposal first.";
      if (draft.status !== "draft") return "This plan is already in review.";
      if (seating.syncing) return "Wait for the last seating change to save, then try again.";
      const { revision, report: next } = await validateDraft(send, eventId, draft);
      seating.setDraftRevision(revision);
      setReviewedVersion(revision.version);
      return next.valid ? null : `The API review found ${next.blockers} blocker(s)${next.warnings ? ` and ${next.warnings} warning(s)` : ""}. Fix the items marked ✕ in the planner, then submit again.`;
    }),
    returnToDraft: () => run(async () => {
      if (!draft || (draft.status !== "review" && draft.status !== "publishing")) return "Only a plan in review can be sent back to draft.";
      seating.setDraftRevision(await reopenDraft(send, eventId, draft));
      return null;
    }),
    publish: (revisionId, acknowledgeWarnings) => run(async () => {
      if (!isOwner) return "Only the event owner can publish.";
      if (!draft || draft.id !== revisionId || draft.status !== "review") return "Only the plan in review can be published.";
      if ((draft.validationReport?.warnings ?? 0) > 0 && !acknowledgeWarnings) return "Tick the box to confirm you have read the review warnings, then publish.";
      await publishDraft(send, eventId, draft, Boolean(acknowledgeWarnings));
      await Promise.all([seating.reload(), refresh()]);
      return null;
    }),
    rollbackTo: (revisionId) => run(async () => {
      if (!isOwner) return "Only the event owner can roll back.";
      const replace = draft && (draft.status === "draft" || draft.status === "review") ? draft : null;
      seating.adoptDraft(await rollbackToRevision(send, eventId, revisionId, replace));
      await refresh();
      return null;
    }),
    canRollback: (revisionId) => isOwner && history.some((r) => r.id === revisionId && r.status === "superseded" && Boolean(r.publishedAt)),
  };
}

export function useRevisions(): RevisionStore {
  const store = useContext(RevisionContext);
  if (!store) throw new Error("useRevisions must be used inside <RevisionProvider>");
  return store;
}
