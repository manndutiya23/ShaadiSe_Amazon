import { seatCount } from "../../domain/geometry";
import { useApiHealth } from "../../hooks/useServiceHealth";
import { AWS_CONFIG, useApiTarget } from "../../lib/apiTarget";
import { ApiConnectionCard } from "../auth/ApiConnectionCard";
import { useGuestStore } from "../guests/guestStore";
import { useRevisions } from "../publish/revisionStore";
import { useSeatingOptimization } from "../seating/seatingStore";
import { useVenueStore } from "../venue/venueStore";
import type { SectionId } from "../../components/AppShell";

type StepStatus = "ready" | "next" | "later";

export function Dashboard({ onNavigate }: { onNavigate: (section: SectionId) => void }) {
  const { venue } = useVenueStore();
  const { guests, serviceMode: guestMode } = useGuestStore();
  const optimizer = useSeatingOptimization();
  const { published } = useRevisions();
  const target = useApiTarget();
  const api = useApiHealth(target.mode === "aws" ? AWS_CONFIG.apiBaseUrl : "/api");
  const attending = guests.filter((g) => g.status === "active").length;
  // A step is available once what it needs exists; the first unavailable one is "next".
  const haveGuests = attending > 0;
  const haveProposal = Boolean(optimizer.result);
  const available = [haveGuests || guests.length === 0, true, haveGuests, haveGuests, haveProposal, haveProposal, Boolean(published)];
  const steps: Array<{ label: string; section: SectionId }> = [
    { label: "Import guests", section: "guests" },
    { label: "Arrange venue", section: "venue" },
    { label: "Seating preferences", section: "seating" },
    { label: "Optimise", section: "seating" },
    { label: "Review & edit", section: "seating" },
    { label: "Publish", section: "guest-experience" },
    { label: "Guests find seats", section: "guest-experience" },
  ];
  const done = [haveGuests, Boolean(venue), optimizer.constraints.length > 0, haveProposal, optimizer.manualGuestIds.size > 0 || haveProposal, Boolean(published), Boolean(published)];
  const firstOpen = done.findIndex((d) => !d);
  const journey = steps.map((step, i): typeof step & { status: StepStatus } => ({
    ...step,
    status: i === firstOpen ? "next" : available[i] ? "ready" : "later",
  }));

  return (
    <div className="dashboard">
      <section className="hero-card">
        <div>
          <p className="eyebrow">Seating plan journey</p>
          <h2>From guest list to every guest in their seat.</h2>
          <p className="muted">
            Arrange the real venue, describe how families should sit, let the optimiser propose a plan, then review,
            publish and share it with guests.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => onNavigate("venue")}>
          Open venue workspace
        </button>
      </section>

      <ol className="journey" aria-label="Workflow steps">
        {journey.map((step, index) => (
          <li key={step.label} className={`journey-step ${step.status}`}>
            <span className="journey-index">{index + 1}</span>
            <button type="button" className="link-button" onClick={() => onNavigate(step.section)}>
              {step.label}
            </button>
            <span className="journey-status">
              {step.status === "ready" ? "Available" : step.status === "next" ? "Next up" : "After earlier steps"}
            </span>
          </li>
        ))}
      </ol>

      <ApiConnectionCard />

      <div className="stat-grid">
        <article className="stat-card">
          <span className="stat-label">Venue</span>
          <strong>{venue?.name ?? "Loading…"}</strong>
          <p className="muted">
            {venue
              ? `${venue.dimensions.width} × ${venue.dimensions.height} m · ${venue.venueType} · geometry v${venue.geometryVersion}`
              : "Loading venue"}
          </p>
        </article>
        <article className="stat-card">
          <span className="stat-label">Tables · seats</span>
          <strong className="tabular">
            {venue ? `${venue.tables.length} · ${seatCount(venue)}` : "—"}
          </strong>
          <p className="muted">Seats come from table capacities in the venue layout.</p>
        </article>
        <article className="stat-card">
          <span className="stat-label">Guests</span>
          <strong className="tabular">{guests.length === 0 ? "Not imported yet" : `${attending} attending · ${guests.length - attending} cancelled`}</strong>
          <p className="muted">
            {guests.length === 0
              ? "Upload a guest CSV on the Guests page."
              : `${new Set(guests.map((g) => g.familyGroupId)).size} family groups · ${guestMode === "mock" ? "stored in this browser (mock, no API yet)" : "stored on the AWS API for this event"}`}
          </p>
        </article>
        <article className="stat-card">
          <span className="stat-label">Services</span>
          <ul className="service-list">
            <li>
              <span className={`status-dot ${api.state === "up" ? "status-live" : "status-pending"}`} />
              {target.mode === "aws" ? "AWS API" : "Local Node API"}:{" "}
              {api.state === "checking" ? "checking…" : api.state === "up" ? (target.mode === "aws" ? (target.signedInAs ? "connected, signed in" : "reachable, not signed in") : "connected") : "not reachable"}
            </li>
            <li>
              <span className={`status-dot ${optimizer.status === "running" || optimizer.status === "submitting" || (optimizer.result && !optimizer.isStale) ? "status-live" : "status-pending"}`} />
              Seating workflow: {optimizer.status === "running" ? "optimising…" : optimizer.status === "submitting" ? "starting…" : optimizer.status === "error" ? "last run failed" : optimizer.result ? (optimizer.isStale ? "proposal needs refresh" : "proposal available") : "ready to generate"}
            </li>
          </ul>
        </article>
      </div>
    </div>
  );
}
