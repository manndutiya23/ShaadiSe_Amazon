import { useState, type FormEvent } from "react";
import { useEventContext } from "../../lib/eventContext";
import { demoEvent } from "../../mocks/demoVenue";
import { ApiConnectionCard } from "../auth/ApiConnectionCard";
import { AWS_ONLY } from "../../lib/apiTarget";

/**
 * Shown in AWS mode until one event is resolved. No event-scoped store mounts behind it,
 * so nothing loads, saves or creates data for an event the API has not listed.
 */
export function EventGate() {
  const ctx = useEventContext();
  const [name, setName] = useState(demoEvent.name);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setProblem(null);
    const error = await action();
    setBusy(false);
    setProblem(error);
  };

  const create = (event: FormEvent) => {
    event.preventDefault();
    void run(() => ctx.createOwnerEvent(name));
  };

  return (
    <div className="event-gate">
      {ctx.status === "loading" && (
        <section className="panel" role="status" aria-live="polite">
          <p className="eyebrow">AWS event</p>
          <h2>Finding your events…</h2>
          <p className="muted">Asking the API which weddings this account owns or coordinates.</p>
        </section>
      )}

      {ctx.status === "signed_out" && (
        <section className="panel">
          <p className="eyebrow">AWS event</p>
          <h2>Sign in to open your wedding</h2>
          <p className="muted">In AWS mode guests, venue and seating belong to an event on the deployed API. Sign in below{AWS_ONLY ? "." : ", or switch back to Local to use the browser demo."}</p>
        </section>
      )}

      {ctx.status === "choose" && (
        <section className="panel" aria-labelledby="choose-event-title">
          <p className="eyebrow">AWS event</p>
          <h2 id="choose-event-title">Which wedding do you want to open?</h2>
          <p className="muted">This account has access to {ctx.events.length} events.</p>
          <ul className="event-list">
            {ctx.events.map((e) => (
              <li key={e.eventId}>
                <button type="button" className="event-choice" onClick={() => ctx.selectEvent(e.eventId)}>
                  <strong>{e.name}</strong>
                  <span className="pill pill-muted">{e.role === "owner" ? "Owner" : "Coordinator"}</span>
                  <span className="muted small mono">{e.eventId.slice(0, 8)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {ctx.status === "revoked" && (
        <section className="panel" role="alert">
          <p className="eyebrow">AWS event</p>
          <h2>Your coordinator access has ended</h2>
          <p className="muted">
            This account used to coordinate a wedding, but the owner has removed that access and no other event is shared with it. Ask the owner to
            invite you again. A new event is not created automatically for accounts in this state.
          </p>
          <button type="button" className="btn btn-ghost btn-small" onClick={ctx.refresh}>Check again</button>
        </section>
      )}

      {ctx.status === "no_event" && (
        <section className="panel" aria-labelledby="create-event-title">
          <p className="eyebrow">AWS event</p>
          <h2 id="create-event-title">No wedding on this account yet</h2>
          <p className="muted">Create one to become its owner. You can then save a venue, add guests and invite a coordinator.</p>
          <form className="event-create" onSubmit={create}>
            <label>
              Event name
              <input type="text" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} required />
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
              {busy ? "Creating…" : "Create event"}
            </button>
          </form>
          {ctx.legacyEvents.length > 0 && (
            <div className="event-legacy">
              <p className="small">
                This browser also remembers {ctx.legacyEvents.length === 1 ? "an event" : `${ctx.legacyEvents.length} events`} created before the API
                listed owner events. Reconnecting asks the API to confirm you own it.
              </p>
              {ctx.legacyEvents.map((legacy) => (
                <button key={legacy.eventId} type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void run(() => ctx.reconnectLegacyEvent(legacy))}>
                  Reconnect event {legacy.eventId.slice(0, 8)}
                </button>
              ))}
            </div>
          )}
          {problem && <p className="notice notice-error">{problem}</p>}
        </section>
      )}

      {ctx.status === "error" && (
        <section className="panel" role="alert">
          <p className="eyebrow">AWS event</p>
          <h2>Could not load your events</h2>
          <p className="notice notice-error">{ctx.error}</p>
          <button type="button" className="btn btn-ghost btn-small" onClick={ctx.refresh}>Try again</button>
        </section>
      )}

      <ApiConnectionCard />
    </div>
  );
}
