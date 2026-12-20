import { useMemo } from "react";
import type { SectionId } from "../../components/AppShell";
import { ConstraintsPanel } from "../constraints/ConstraintsPanel";
import { useGuestStore } from "../guests/guestStore";
import { useApiTarget } from "../../lib/apiTarget";
import { useVenueStore } from "../venue/venueStore";
import { AssignmentBoard } from "./AssignmentBoard";
import { useSeatingOptimization } from "./seatingStore";

export function SeatingPlanner({ onNavigate }: { onNavigate: (section: SectionId) => void }) {
  const { venue, saveState, missing: venueMissing } = useVenueStore();
  const { guests, state: guestState } = useGuestStore();
  const optimizer = useSeatingOptimization();
  const { result, status, error, isStale, constraintsChanged, manualGuestIds, constraints, generate, clearResult } = optimizer;
  const target = useApiTarget();

  const activeGuests = guests.filter((guest) => guest.status === "active");
  const activeIds = useMemo(() => new Set(activeGuests.map((g) => g.id)), [activeGuests]);
  // Only count assignments for guests who still exist and are attending.
  const assignments = useMemo(() => (result?.assignments ?? []).filter((a) => activeIds.has(a.guestId)), [result, activeIds]);
  const assignedGuestIds = new Set(assignments.map((assignment) => assignment.guestId));
  const unassigned = activeGuests.filter((guest) => !assignedGuestIds.has(guest.id));
  const tablesUsed = new Set(assignments.map((a) => a.tableId)).size;
  const lockedCount = assignments.filter((a) => a.locked).length;
  const changedByOptimizer = useMemo(() => new Set(result?.changedGuestIds ?? []), [result]);
  const constraintById = useMemo(() => new Map(constraints.map((c) => [c.id, c])), [constraints]);
  const edited = manualGuestIds.size > 0;

  const busy = status === "submitting" || status === "running";
  const canGenerate = Boolean(
    venue &&
      guestState === "ready" &&
      activeGuests.length > 0 &&
      venue.tables.length > 0 &&
      !busy,
  );
  // After manual edits the optimizer's own counts are out of date, so count from the current assignments.
  const assignedCount = assignments.length;
  const unassignedCount = unassigned.length;

  return (
    <div className="seating-page">
      <header className="seating-header">
        <div>
          <p className="eyebrow">Optimizer workflow · {target.mode === "aws" ? "deployed AWS API" : "local API"}{optimizer.result && optimizer.resultSource && optimizer.resultSource !== target.mode ? ` (current proposal came from the ${optimizer.resultSource === "aws" ? "AWS" : "local"} API)` : ""}</p>
          <h2>Seating planner</h2>
          <p className="muted">
            Generate a proposal from the current guest list and venue layout. Review table assignments,
            compromises and guests who could not be seated.
          </p>
        </div>
        <div className="seating-actions">
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate("guests")}>Manage guests</button>
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate("venue")}>Edit venue</button>
        </div>
      </header>

      <section className="seating-config panel">
        <div className="seating-config-copy">
          <p className="eyebrow">Ready check</p>
          <strong>
            {activeGuests.length} attending · {venue?.tables.length ?? 0} tables ·{" "}
            {venue?.tables.reduce((sum, table) => sum + table.capacity, 0) ?? 0} seats
          </strong>
          <p className="muted small">
            {target.mode === "aws"
              ? "Guests, venue, seating rules and the seating draft are saved on the AWS API for this event. Seating runs through API Gateway, Step Functions and the optimizer Lambda."
              : "Guest and venue records stay in browser storage. Seating is calculated by the local Node API and Python optimizer; this is not the deployed AWS workflow."}
          </p>
        </div>
        <button type="button" className="btn btn-primary" disabled={!canGenerate} onClick={() => void generate()}>
          {status === "submitting" ? "Starting…" : status === "running" ? "Optimising…" : result ? "Re-optimise (keeps locked seats)" : "Generate seating"}
        </button>
      </section>

      {target.mode === "aws" && (optimizer.draft || optimizer.publishedRevisionNumber !== null || optimizer.syncing) && (
        <p className="muted small" role="status">
          {optimizer.draft
            ? `Saved on the AWS API as draft revision ${optimizer.draft.revisionNumber} (${optimizer.draft.status === "review" ? "in review: send it back to draft to edit" : optimizer.draft.status}).`
            : optimizer.publishedRevisionNumber !== null
              ? `Showing published revision ${optimizer.publishedRevisionNumber}. Your first change starts a new draft from it.`
              : ""}
          {optimizer.syncing ? " Saving to the AWS API…" : ""}
        </p>
      )}
      {optimizer.syncError && <p className="notice notice-error" role="alert">{optimizer.syncError}</p>}

      <ConstraintsPanel />

      {!venue && <p className="notice notice-error">{venueMissing ? "This event has no venue yet. Set one up on the Venue page and save it." : "The venue is still loading or could not be loaded."}</p>}
      {guestState === "loading" && <p className="muted">Loading guest list…</p>}
      {guestState === "error" && <p className="notice notice-error">The guest list could not be loaded. Refresh the page and retry.</p>}
      {activeGuests.length === 0 && guestState === "ready" && (
        <p className="notice notice-error">No attending guests yet. Import a guest CSV before generating seating.</p>
      )}
      {venue && venue.tables.length === 0 && (
        <p className="notice notice-error">This venue has no tables. Add tables in the Venue workspace first.</p>
      )}
      {saveState === "unsaved" && (
        <p className="notice notice-warning">Venue edits are not saved to browser storage yet. The optimizer will use the current on-screen layout.</p>
      )}
      {isStale && (
        <p className="notice notice-warning">
          The guest list or venue has changed since this proposal was generated. It is stale; generate a fresh proposal before relying on it.
        </p>
      )}
      {busy && (
        <div className="seating-progress panel" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <div>
            <strong>{status === "submitting" ? (target.mode === "aws" ? "Sending the request to the AWS API…" : "Sending the request to the local API…") : (target.mode === "aws" ? "Step Functions is running the optimizer Lambda…" : "The Python optimizer is calculating the seating proposal…")}</strong>
            <p className="muted small">The result will appear here automatically when the run completes.</p>
          </div>
        </div>
      )}
      {status === "error" && error && <p className="notice notice-error">{error}</p>}

      {result && (
        <>
          {result.status === "infeasible" && (
            <p className="notice notice-error">
              The optimizer returned an infeasible proposal. This is a partial result, not a publishable seating plan.
              Review the violations and resolve the capacity or hard-constraint conflicts.
            </p>
          )}
          {isStale && <p className="notice notice-warning">The assignments below are from an older input snapshot and are shown for comparison only.</p>}
          {constraintsChanged && !isStale && (
            <p className="notice notice-warning">Seating rules changed since this proposal was generated. Re-optimise to apply them.</p>
          )}
          {edited && (
            <p className="notice small">
              {manualGuestIds.size} guest{manualGuestIds.size === 1 ? "" : "s"} moved by hand. The violations below were checked before those moves;
              re-optimise to check the plan again. Lock anyone who must stay where you put them.
            </p>
          )}

          <section className="seating-stats">
            <article className="stat-card"><span className="stat-label">Guests seated</span><strong className="tabular">{assignedCount} / {activeGuests.length}</strong></article>
            <article className="stat-card"><span className="stat-label">Unseated</span><strong className="tabular">{unassignedCount}</strong></article>
            <article className="stat-card"><span className="stat-label">Tables used · locked seats</span><strong className="tabular">{tablesUsed} · {lockedCount}</strong></article>
            <article className="stat-card"><span className="stat-label">{edited ? "Violations (before edits)" : "Violations"}</span><strong className="tabular">{result.violations.length}</strong></article>
          </section>

          <section className="panel seating-results">
            <div className="seating-section-heading">
              <div>
                <p className="eyebrow">{edited ? "Optimizer output, edited by hand" : "Optimizer output"}</p>
                <h3>Guest-to-table assignments</h3>
                {changedByOptimizer.size > 0 && <p className="muted small">{changedByOptimizer.size} guests changed table in the last run.</p>}
              </div>
              <span className="pill pill-muted">{new Date(result.generatedAt).toLocaleString()}</span>
            </div>
            {venue && <AssignmentBoard tables={venue.tables} guests={guests} assignments={assignments} changedByOptimizer={changedByOptimizer} />}
          </section>

          {result.violations.length > 0 && (
            <section className="panel seating-results">
              <p className="eyebrow">Explainability</p>
              <h3>Constraints and compromises</h3>
              <div className="violation-list">
                {result.violations.map((violation, index) => (
                  <article className={`violation violation-${violation.severity}`} key={`${violation.code}:${index}`}>
                    <div className="violation-heading">
                      <strong>{violation.code.replaceAll("_", " ").toLowerCase()}</strong>
                      <span className="badge">{violation.severity}</span>
                    </div>
                    {violation.constraintId && constraintById.get(violation.constraintId) && (
                      <p className="small">Rule: {constraintById.get(violation.constraintId)?.description}</p>
                    )}
                    <p>{violation.message}</p>
                    {violation.affectedGuestIds?.length ? <span className="muted small">{violation.affectedGuestIds.length} affected guest(s)</span> : null}
                  </article>
                ))}
              </div>
            </section>
          )}

          {result.explanations.length > 0 && (
            <section className="panel seating-results">
              <p className="eyebrow">Why this proposal looks this way</p>
              <ul className="explanation-list">{result.explanations.map((line, index) => <li key={index}>{line}</li>)}</ul>
            </section>
          )}

          <div className="seating-footer">
            <span className="muted small">This is the working draft. Guests see only a published revision.</span>
            <div className="seating-actions">
              {target.mode !== "aws" && <button type="button" className="btn btn-ghost btn-small" onClick={clearResult}>Clear proposal</button>}
              <button type="button" className="btn btn-primary btn-small" onClick={() => onNavigate("guest-experience")}>Review and publish</button>
            </div>
          </div>
        </>
      )}

      {!result && status === "idle" && (
        <section className="panel seating-empty">
          <p className="eyebrow">{target.mode === "aws" ? "Ready for an AWS run" : "Ready for a local run"}</p>
          <h3>Turn this guest list and venue into a seating proposal.</h3>
          <p className="muted">
            The optimizer uses guest profiles, venue geometry and the seating rules above. After it runs you can move,
            swap and lock guests by hand; re-optimising keeps locked seats and leaves valid seats alone where it can.
          </p>
        </section>
      )}
    </div>
  );
}
