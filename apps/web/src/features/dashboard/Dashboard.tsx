import { seatCount } from "../../domain/geometry";
import { useApiHealth } from "../../hooks/useServiceHealth";
import { useGuestStore } from "../guests/guestStore";
import { useSeatingOptimization } from "../seating/seatingStore";
import { useVenueStore } from "../venue/venueStore";
import type { SectionId } from "../../components/AppShell";

const JOURNEY: Array<{ label: string; section: SectionId; status: "ready" | "next" | "later" }> = [
  { label: "Import guests", section: "guests", status: "next" },
  { label: "Arrange venue", section: "venue", status: "ready" },
  { label: "Seating preferences", section: "seating", status: "later" },
  { label: "Optimise", section: "seating", status: "later" },
  { label: "Review & edit", section: "seating", status: "later" },
  { label: "Publish", section: "guest-experience", status: "later" },
  { label: "Guests find seats", section: "guest-experience", status: "later" },
];

export function Dashboard({ onNavigate }: { onNavigate: (section: SectionId) => void }) {
  const { venue } = useVenueStore();
  const { guests } = useGuestStore();
  const optimizer = useSeatingOptimization();
  const api = useApiHealth();
  const attending = guests.filter((g) => g.status === "active").length;
  const journey = JOURNEY.map((step) => (step.section === "guests" ? { ...step, status: guests.length > 0 ? ("ready" as const) : step.status } : step));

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
              {step.status === "ready" ? "Available" : step.status === "next" ? "Next up" : "Planned"}
            </span>
          </li>
        ))}
      </ol>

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
              : `${new Set(guests.map((g) => g.familyGroupId)).size} family groups · stored in this browser (mock, no API yet)`}
          </p>
        </article>
        <article className="stat-card">
          <span className="stat-label">Services</span>
          <ul className="service-list">
            <li>
              <span className={`status-dot ${api.state === "up" ? "status-live" : "status-pending"}`} />
              Node API:{" "}
              {api.state === "checking" ? "checking…" : api.state === "up" ? "connected" : "not running (frontend uses mock data)"}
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
