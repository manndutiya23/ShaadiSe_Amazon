import { useMemo } from "react";
import type { SectionId } from "../../components/AppShell";
import { useGuestStore } from "../guests/guestStore";
import { useVenueStore } from "../venue/venueStore";
import { useSeatingOptimization } from "./seatingStore";

export function SeatingPlanner({ onNavigate }: { onNavigate: (section: SectionId) => void }) {
  const { venue, saveState } = useVenueStore();
  const { guests, state: guestState } = useGuestStore();
  const { result, status, error, isStale, generate, clearResult } = useSeatingOptimization();

  const activeGuests = guests.filter((guest) => guest.status === "active");
  const assignments = result?.assignments ?? [];
  const assignedGuestIds = new Set(assignments.map((assignment) => assignment.guestId));
  const unassigned = activeGuests.filter((guest) => !assignedGuestIds.has(guest.id));
  const tablesWithGuests = useMemo(
    () =>
      venue?.tables
        .map((table) => ({
          table,
          assignments: assignments.filter((assignment) => assignment.tableId === table.id),
        }))
        .filter((entry) => entry.assignments.length > 0) ?? [],
    [venue, assignments],
  );

  const busy = status === "submitting" || status === "running";
  const canGenerate = Boolean(
    venue &&
      guestState === "ready" &&
      activeGuests.length > 0 &&
      venue.tables.length > 0 &&
      !busy,
  );
  const assignedCount = result?.metrics?.assignedCount ?? assignments.length;
  const unassignedCount = result?.metrics?.unassignedCount ?? unassigned.length;

  return (
    <div className="seating-page">
      <header className="seating-header">
        <div>
          <p className="eyebrow">C3 · Local optimizer workflow</p>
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
            Guest and venue records stay in browser storage. Seating is calculated by the local Node API and
            Python optimizer; this is not the deployed AWS workflow.
          </p>
        </div>
        <button type="button" className="btn btn-primary" disabled={!canGenerate} onClick={() => void generate()}>
          {status === "submitting" ? "Starting…" : status === "running" ? "Optimising…" : result ? "Generate again" : "Generate seating"}
        </button>
      </section>

      {!venue && <p className="notice notice-error">The venue is still loading or could not be loaded.</p>}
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
            <strong>{status === "submitting" ? "Sending request to the local API…" : "Python optimizer is calculating the seating proposal…"}</strong>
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

          <section className="seating-stats">
            <article className="stat-card"><span className="stat-label">Guests seated</span><strong className="tabular">{assignedCount} / {activeGuests.length}</strong></article>
            <article className="stat-card"><span className="stat-label">Unseated</span><strong className="tabular">{unassignedCount}</strong></article>
            <article className="stat-card"><span className="stat-label">Tables used</span><strong className="tabular">{result.metrics?.tablesUsed ?? tablesWithGuests.length}</strong></article>
            <article className="stat-card"><span className="stat-label">Violations</span><strong className="tabular">{result.violations.length}</strong></article>
          </section>

          <section className="panel seating-results">
            <div className="seating-section-heading">
              <div><p className="eyebrow">Optimizer output</p><h3>Guest-to-table assignments</h3></div>
              <span className="pill pill-muted">{new Date(result.generatedAt).toLocaleString()}</span>
            </div>
            {tablesWithGuests.length === 0 ? (
              <p className="muted">The optimizer did not return any guest assignments.</p>
            ) : (
              <div className="assignment-grid">
                {tablesWithGuests.map(({ table, assignments: tableAssignments }) => (
                  <article className="assignment-card" key={table.id}>
                    <div className="assignment-card-heading">
                      <strong>{table.label}</strong>
                      <span className="muted tabular">{tableAssignments.length} / {table.capacity}</span>
                    </div>
                    <ol>
                      {tableAssignments.map((assignment) => {
                        const guest = guests.find((item) => item.id === assignment.guestId);
                        return (
                          <li key={assignment.guestId}>
                            {guest?.fullName ?? "Unknown guest"}
                            {assignment.locked && <span className="badge badge-gold">Locked</span>}
                          </li>
                        );
                      })}
                    </ol>
                  </article>
                ))}
              </div>
            )}
          </section>

          {unassigned.length > 0 && (
            <section className="panel seating-results">
              <p className="eyebrow">Needs attention</p>
              <h3>Guests without a seat ({unassigned.length})</h3>
              <ul className="unassigned-list">
                {unassigned.map((guest) => <li key={guest.id}>{guest.fullName} <span className="muted">· {guest.familyGroupId}</span></li>)}
              </ul>
            </section>
          )}

          {result.violations.length > 0 && (
            <section className="panel seating-results">
              <p className="eyebrow">Explainability</p>
              <h3>Constraints and compromises</h3>
              <div className="violation-list">
                {result.violations.map((violation, index) => (
                  <article className={`violation violation-${violation.severity}`} key={`${violation.code}:${index}`}>
                    <div className="violation-heading">
                      <strong>{violation.code.replaceAll("_", " ")}</strong>
                      <span className="badge">{violation.severity}</span>
                    </div>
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
            <span className="muted small">Proposal only · not published · no guest-facing lookup is active.</span>
            <button type="button" className="btn btn-ghost btn-small" onClick={clearResult}>Clear proposal</button>
          </div>
        </>
      )}

      {!result && status === "idle" && (
        <section className="panel seating-empty">
          <p className="eyebrow">Ready for a local run</p>
          <h3>Turn this guest list and venue into a seating proposal.</h3>
          <p className="muted">
            The optimizer uses guest profiles and venue geometry. It can preserve valid assignments from an earlier
            proposal when you generate again. Preferences in this first connected slice come from imported guest data;
            custom constraint editing is not connected yet.
          </p>
        </section>
      )}
    </div>
  );
}
