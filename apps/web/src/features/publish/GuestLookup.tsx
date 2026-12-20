import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { Venue } from "../../domain/venue";
import { AWS_CONFIG } from "../../lib/apiTarget";
import { chairPosition, findRoute } from "./directions";
import { REVISIONS_KEY, type LookupGuest, type PlanRevision, type RevisionSnapshot } from "./revisionStore";
import { VenueMap } from "./VenueMap";

interface PublishedPlan {
  revision: PlanRevision;
  snapshot: RevisionSnapshot;
  showCompanions: boolean;
}
interface PublicGuestLookup {
  event: { name: string };
  guest: { name: string };
  assignment: { tableLabel: string; seatNumber: number | null };
  venueMap: {
    venueName: string;
    dimensions: { width: number; height: number; unit: "meters" };
    objects: Array<{
      type: "stage" | "mandap" | "dance_floor" | "entrance" | "exit" | "walkway" |
        "pillar" | "buffet" | "service_area" | "no_placement_zone" | "decoration";
      label: string;
      position: { x: number; y: number };
      dimensions: { width: number; height: number };
      rotationDegrees: number;
    }>;
    tables: Array<{
      label: string;
      shape: "round" | "rectangular" | "long" | "custom";
      position: { x: number; y: number };
      dimensions: { width: number; height: number };
      rotationDegrees: number;
      chairs: Array<{ position: { x: number; y: number } }>;
    }>;
    destination: { tableIndex: number; seatIndex: number | null };
    entrances: Array<{ label: string; position: { x: number; y: number } }>;
  };
  directions: {
    nearestEntrance: string | null;
    approximateStraightLineDistanceMeters: number | null;
    note: string;
  };
  publishedRevision: { revisionNumber: number; publishedAt: string | null };
  tableCompanions?: Array<{ name: string; seatNumber: number | null }>;
}

function parsePublicToken(hash: string): { provided: boolean; token: string | null } {
  if (!hash.startsWith("#/find")) return { provided: false, token: null };
  const queryStart = hash.indexOf("?");
  if (queryStart < 0) return { provided: false, token: null };
  const params = new URLSearchParams(hash.slice(queryStart + 1));
  const token = params.get("token");
  return {
    provided: token !== null,
    token: token && /^gst_[A-Za-z0-9_-]{43}$/.test(token) ? token : null,
  };
}

/** Local preview only; the secure QR flow uses a one-time invitation token and the AWS API. */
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

function safePublicVenue(result: PublicGuestLookup): Venue {
  const now = new Date().toISOString();
  const objects: Venue["objects"] = result.venueMap.objects.map((object, index) => ({
    id: `public-object-${index}`,
    type: object.type,
    label: object.label,
    position: object.position,
    dimensions: object.dimensions,
    rotationDegrees: object.rotationDegrees,
  }));
  const tables: Venue["tables"] = result.venueMap.tables.map((table, tableIndex) => ({
    id: `public-table-${tableIndex}`,
    label: table.label,
    shape: table.shape,
    capacity: Math.max(1, table.chairs.length),
    position: table.position,
    dimensions: table.dimensions,
    rotationDegrees: table.rotationDegrees,
    locked: false,
    chairs: tableIndex === result.venueMap.destination.tableIndex &&
      result.venueMap.destination.seatIndex === null
      ? []
      : table.chairs.map((chair, seatIndex) => ({
          id: `public-chair-${tableIndex}-${seatIndex}`,
          position: chair.position,
          locked: false,
        })),
  }));
  return {
    id: "public-venue",
    eventId: "public-event",
    name: result.venueMap.venueName,
    venueType: "indoor",
    dimensions: result.venueMap.dimensions,
    geometryVersion: 1,
    objects,
    tables,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * A QR invitation carries a one-time bearer token in the SPA URL fragment.
 * The fragment is removed from browser history before the token is submitted.
 * No owner stores or full guest list are loaded on this page.
 */
export function GuestLookup({ onExit }: { onExit?: () => void }) {
  const plan = useMemo(loadPublishedPlan, []);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [tokenLookupStarted, setTokenLookupStarted] = useState(false);
  const [publicResult, setPublicResult] = useState<PublicGuestLookup | null>(null);
  const [publicError, setPublicError] = useState<string | null>(null);
  const [publicLoading, setPublicLoading] = useState(false);

  useEffect(() => {
    // Runs on load and whenever a new invitation link is opened in the same tab (only the #hash changes),
    // so a previous guest's seat is never left on screen.
    let current = 0;
    const lookUpFromHash = () => {
    const parsed = parsePublicToken(window.location.hash);
    if (!parsed.provided) return;
    const request = ++current;
    // Keep the SPA route, but remove the bearer credential from the address bar.
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#/find`);
    setTokenLookupStarted(true);
    setPublicResult(null);
    setPublicError(null);
    if (!parsed.token) {
      setPublicError("We couldn't find a published seat for this invitation. Check the link or ask the welcome desk.");
      return;
    }
    const token = parsed.token;
    setPublicLoading(true);
    void (async () => {
      try {
        const response = await fetch(`${AWS_CONFIG.apiBaseUrl}/guest-lookup`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ lookupToken: token }),
          cache: "no-store",
          referrerPolicy: "no-referrer",
          credentials: "omit",
        });
        const payload = await response.json().catch(() => null) as PublicGuestLookup | { error?: { message?: string } } | null;
        if (request !== current) return;
        if (!response.ok || !payload || "error" in payload) {
          throw new Error("We couldn't find a published seat for this invitation. Check the link or ask the welcome desk.");
        }
        setPublicResult(payload as PublicGuestLookup);
      } catch {
        if (request === current) setPublicError("We couldn't find a published seat for this invitation. Check the link or ask the welcome desk.");
      } finally {
        if (request === current) setPublicLoading(false);
      }
    })();
    };
    lookUpFromHash();
    window.addEventListener("hashchange", lookUpFromHash);
    return () => { current += 1; window.removeEventListener("hashchange", lookUpFromHash); };
  }, []);
  const resultRef = useRef<HTMLElement>(null);
  // On a phone the result sits below the form: bring it into view after a successful lookup.
  useEffect(() => { if (found) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [found]);

  const route = useMemo(() => (plan && found ? findRoute(plan.snapshot.venue, found.tableId, found.chairId) : null), [plan, found]);
  const goal = useMemo(() => {
    const table = plan && found ? plan.snapshot.venue.tables.find((t) => t.id === found.tableId) : undefined;
    return table ? chairPosition(table, found?.chairId) : undefined;
  }, [plan, found]);
  const publicVenue = useMemo(() => publicResult ? safePublicVenue(publicResult) : null, [publicResult]);
  const publicDestinationTableId = publicResult ? `public-table-${publicResult.venueMap.destination.tableIndex}` : "";
  const publicDestinationChairId = publicResult?.venueMap.destination.seatIndex === null || publicResult?.venueMap.destination.seatIndex === undefined
    ? undefined
    : `public-chair-${publicResult.venueMap.destination.tableIndex}-${publicResult.venueMap.destination.seatIndex}`;
  const publicRoute = useMemo(() => publicVenue && publicResult
    ? findRoute(publicVenue, publicDestinationTableId, publicDestinationChairId)
    : null, [publicVenue, publicResult, publicDestinationTableId, publicDestinationChairId]);
  const publicGoal = useMemo(() => {
    const table = publicVenue?.tables.find((item) => item.id === publicDestinationTableId);
    return table ? chairPosition(table, publicDestinationChairId) : undefined;
  }, [publicVenue, publicDestinationTableId, publicDestinationChairId]);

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
          <h1>{publicResult?.event.name ?? "Wedding celebration"}</h1>
        </div>
        {onExit && !tokenLookupStarted && <button type="button" className="btn btn-ghost btn-small" onClick={onExit}>Back to planner</button>}
      </header>

      {tokenLookupStarted ? (
        publicLoading ? (
          <section className="panel lookup-card" aria-live="polite">
            <h2>Finding your seat…</h2>
            <p className="muted">Checking the latest published seating plan.</p>
          </section>
        ) : publicError ? (
          <section className="panel lookup-card" role="alert">
            <h2>We couldn't find your seat</h2>
            <p className="muted">{publicError}</p>
          </section>
        ) : publicResult && publicVenue ? (
          <section className="panel lookup-result" aria-live="polite">
            <p className="eyebrow">Welcome, {publicResult.guest.name.split(" ")[0]}</p>
            <h2>{publicResult.assignment.tableLabel}{publicResult.assignment.seatNumber ? ` · seat ${publicResult.assignment.seatNumber}` : ""}</h2>
            {publicRoute ? (
              <p className="muted">
                From {publicRoute.startLabel}, follow the dotted route to your table — about {Math.max(5, Math.round(publicRoute.lengthMeters / 5) * 5)} m on the simplified plan.
              </p>
            ) : publicResult.directions.nearestEntrance ? (
              <p className="muted">
                Your table is about {publicResult.directions.approximateStraightLineDistanceMeters ?? "—"} m in a straight line from {publicResult.directions.nearestEntrance}. Ask an usher to guide you around the room.
              </p>
            ) : (
              <p className="muted">Your table is highlighted on the venue plan. Ask an usher at the entrance if you need help finding it.</p>
            )}
            <div className="lookup-map">
              <VenueMap
                venue={publicVenue}
                highlightTableId={publicDestinationTableId}
                route={publicRoute}
                goal={publicGoal}
                title={`Venue plan with the route to ${publicResult.assignment.tableLabel}`}
              />
            </div>
            <p className="muted small">{publicResult.directions.note}</p>
            {publicResult.tableCompanions && publicResult.tableCompanions.length > 0 && (
              <div>
                <h3>Sharing your table</h3>
                <p className="muted">{publicResult.tableCompanions.map((item) => item.name).join(", ")}</p>
              </div>
            )}
            <p className="muted small lookup-foot">
              Seating revision {publicResult.publishedRevision.revisionNumber}{publicResult.publishedRevision.publishedAt
                ? ` · published ${new Date(publicResult.publishedRevision.publishedAt).toLocaleString()}`
                : ""}.
            </p>
          </section>
        ) : null
      ) : !plan ? (
        <section className="panel lookup-card">
          <h2>The seating plan is not published yet</h2>
          <p className="muted">Please check again closer to the event, or ask the welcome desk.</p>
        </section>
      ) : (
        <>
          <form className="panel lookup-card" onSubmit={submit}>
            <p className="notice notice-warning small">Local preview only. A secure QR invitation opens this page with a one-time link and does not ask for a name or code.</p>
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
            <section ref={resultRef} className="panel lookup-result" aria-live="polite">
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
          <p className="muted small lookup-foot">Local preview only. Live guest access uses an individual invitation link.</p>
        </>
      )}
    </div>
  );
}
