import { useMemo, useState, type FormEvent } from "react";
import { chairPosition, findRoute } from "./directions";
import { REVISIONS_KEY, type LookupGuest, type PlanRevision, type RevisionSnapshot } from "./revisionStore";
import { VenueMap } from "./VenueMap";

interface PublishedPlan {
  revision: PlanRevision;
  snapshot: RevisionSnapshot;
  showCompanions: boolean;
}

/** Reads only the published revision. Drafts and revisions in review are never visible here. */
export function loadPublishedPlan(): PublishedPlan | null {
  try {
    const raw = localStorage.getItem(REVISIONS_KEY);
    if (!raw) return null;
    const state = JSON.parse(raw) as { revisions: PlanRevision[]; snapshots: RevisionSnapshot[]; showCompanions: boolean };
    const revision = state.revisions.find((r) => r.status === "published");
    const snapshot = revision && state.snapshots.find((s) => s.revisionId === revision.id);
    return revision && snapshot ? { revision, snapshot, showCompanions: state.showCompanions } : null;
  } catch {
    return null;
  }
}

const normaliseName = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
const normaliseCode = (s: string) => s.trim().toUpperCase().replace(/[\s-]/g, "");

interface Found {
  guest: LookupGuest;
  tableLabel: string;
  seatNumber: number | null;
  companions: string[];
  tableId: string;
  chairId?: string;
}

/**
 * Guest-facing seat lookup (Tier 1 #8, Tier 2 #3). Name plus the code printed on the invitation; no account.
 * Shows only the guest's own table and seat, and table companions only if the owner turned that on.
 * Demo limitation: the published plan is read from this browser's storage, not from the API.
 */
export function GuestLookup({ onExit }: { onExit?: () => void }) {
  const plan = useMemo(loadPublishedPlan, []);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [lockedUntil, setLockedUntil] = useState(0);

  const route = useMemo(() => (plan && found ? findRoute(plan.snapshot.venue, found.tableId, found.chairId) : null), [plan, found]);
  const goal = useMemo(() => {
    const table = plan && found ? plan.snapshot.venue.tables.find((t) => t.id === found.tableId) : undefined;
    return table ? chairPosition(table, found?.chairId) : undefined;
  }, [plan, found]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!plan) return;
    if (Date.now() < lockedUntil) {
      setError("Too many attempts. Wait 30 seconds and try again.");
      return;
    }
    const n = normaliseName(name), c = normaliseCode(code);
    const guest = plan.snapshot.guests.find((g) => normaliseName(g.fullName) === n && g.accessCode === c);
    const assignment = guest && plan.snapshot.assignments.find((a) => a.guestId === guest.id);
    const table = assignment && plan.snapshot.venue.tables.find((t) => t.id === assignment.tableId);
    if (!guest || !assignment || !table) {
      // Same message whether the name or the code was wrong, so the form does not reveal who is invited.
      const next = failures + 1;
      setFailures(next);
      if (next % 5 === 0) setLockedUntil(Date.now() + 30_000);
      setFound(null);
      setError("We could not find that name and code together. Check the spelling and the code on your invitation, or ask the welcome desk.");
      return;
    }
    const chairIndex = assignment.chairId ? table.chairs.findIndex((ch) => ch.id === assignment.chairId) : -1;
    const byId = new Map(plan.snapshot.guests.map((g) => [g.id, g]));
    const companions = plan.showCompanions
      ? plan.snapshot.assignments.filter((a) => a.tableId === table.id && a.guestId !== guest.id).map((a) => byId.get(a.guestId)?.fullName).filter((x): x is string => Boolean(x)).sort()
      : [];
    setError(null);
    setFound({ guest, tableLabel: table.label, seatNumber: chairIndex >= 0 ? chairIndex + 1 : null, companions, tableId: table.id, chairId: assignment.chairId });
  };

  return (
    <div className="lookup-page">
      <header className="lookup-header">
        <span className="brand-mark" aria-hidden="true">S</span>
        <div>
          <p className="eyebrow">Find your seat</p>
          <h1>Aarav &amp; Ananya Wedding</h1>
        </div>
        {onExit && <button type="button" className="btn btn-ghost btn-small" onClick={onExit}>Back to planner</button>}
      </header>

      {!plan ? (
        <section className="panel lookup-card">
          <h2>The seating plan is not published yet</h2>
          <p className="muted">Please check again closer to the event, or ask the welcome desk.</p>
        </section>
      ) : (
        <>
          <form className="panel lookup-card" onSubmit={submit}>
            <label className="field">
              <span>Your full name, as on the invitation</span>
              <input type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} />
            </label>
            <label className="field">
              <span>Invitation code</span>
              <input type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} required maxLength={12} placeholder="6 letters and numbers" />
            </label>
            <button type="submit" className="btn btn-primary">Find my seat</button>
            {error && <p className="notice notice-error" role="alert">{error}</p>}
          </form>

          {found && (
            <section className="panel lookup-result" aria-live="polite">
              <p className="eyebrow">Welcome, {found.guest.fullName.split(" ")[0]}</p>
              <h2>{found.tableLabel}{found.seatNumber ? ` · seat ${found.seatNumber}` : ""}</h2>
              {route ? (
                <p className="muted">
                  From {route.startLabel}, follow the dotted line: about {Math.max(5, Math.round(route.lengthMeters / 5) * 5)} m. Your seat is the orange dot.
                </p>
              ) : (
                <p className="muted">Your table is highlighted on the plan. An usher at the entrance can walk you there.</p>
              )}
              <div className="lookup-map">
                <VenueMap venue={plan.snapshot.venue} highlightTableId={found.tableId} route={route} goal={goal} title={`Venue plan with the route to ${found.tableLabel}`} />
              </div>
              <p className="muted small">Simplified directions drawn from the venue layout, not precise indoor navigation.</p>
              {found.companions.length > 0 && (
                <div>
                  <h3>Sharing your table</h3>
                  <p className="muted">{found.companions.join(", ")}</p>
                </div>
              )}
            </section>
          )}
          <p className="muted small lookup-foot">
            Plan revision {plan.revision.revisionNumber}, published {new Date(plan.revision.publishedAt ?? plan.revision.createdAt).toLocaleString()}. Demo: lookup reads the plan stored in this browser.
          </p>
        </>
      )}
    </div>
  );
}
