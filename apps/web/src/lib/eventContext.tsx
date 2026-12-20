import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DEMO_EVENT_ID, demoEvent } from "../mocks/demoVenue";
import { apiErrorMessage, isRecord, isUuid } from "./awsEventApi";
import { useApiTarget } from "./apiTarget";

/**
 * One event for the whole owner app, resolved once above every event-scoped store
 * (docs/EVENT_CONTEXT_CONTRACT.md). Local mode uses the demo event. AWS mode asks
 * `GET /me/events`; a remembered ID is only a preference and is dropped when the
 * server no longer lists it. Nothing here creates an event without an explicit click.
 */

export type EventRole = "owner" | "coordinator";

export interface EventSummary {
  eventId: string;
  name: string;
  /** Empty in local mode: the local venue store keeps its own venue. */
  venueId: string;
  role: EventRole;
}

export type EventStatus =
  /** Waiting for /me/events. */
  | "loading"
  /** AWS mode without a Cognito sign-in. */
  | "signed_out"
  | "ready"
  /** Several events and no still-valid remembered choice. */
  | "choose"
  /** No active event, but the account was a coordinator before: access was revoked. */
  | "revoked"
  /** No event and no membership history: may create an owner event explicitly. */
  | "no_event"
  | "error";

export interface LegacyOwnerEvent {
  eventId: string;
  venueId: string;
}

interface EventContextValue {
  status: EventStatus;
  source: "local" | "aws";
  /** The selected event once status is "ready". */
  event: EventSummary | null;
  events: EventSummary[];
  error: string | null;
  /** Owner events this browser created before /me/events listed owners; reconnecting re-reads them on the API. */
  legacyEvents: LegacyOwnerEvent[];
  selectEvent: (eventId: string) => void;
  /** Back to the event list (only useful with several events). */
  switchEvent: () => void;
  refresh: () => void;
  /** Explicit owner bootstrap: PUT /events/{new id}. Resolves to an error message or null. */
  createOwnerEvent: (name: string) => Promise<string | null>;
  reconnectLegacyEvent: (legacy: LegacyOwnerEvent) => Promise<string | null>;
}

const EventContext = createContext<EventContextValue | null>(null);

const LOCAL_EVENT: EventSummary = { eventId: DEMO_EVENT_ID, name: demoEvent.name, venueId: "", role: "owner" };
const selectionKey = (userSub: string) => `shaadise.web.selectedEvent.v1.${userSub}`;
/** Written by the earlier per-venue bootstrap (`ensureAwsEvent`); read only to offer a reconnect. */
const legacyPrefix = (userSub: string) => `shaadise.web.awsEvent.${userSub}.`;
const OLD_COORDINATOR_KEY = (userSub: string) => `shaadise.web.selectedCoordinatorEvent.${userSub}`;

function parseEvents(payload: unknown): { events: EventSummary[]; hasMembershipHistory: boolean } | null {
  if (!isRecord(payload) || !Array.isArray(payload.events) || typeof payload.hasMembershipHistory !== "boolean") return null;
  const byId = new Map<string, EventSummary>();
  for (const raw of payload.events) {
    if (!isRecord(raw) || !isUuid(raw.eventId) || !isUuid(raw.venueId)) continue;
    if (raw.role !== "owner" && raw.role !== "coordinator") continue;
    // If one event is listed under both roles, the owner entry wins.
    if (byId.get(raw.eventId)?.role === "owner") continue;
    byId.set(raw.eventId, { eventId: raw.eventId, venueId: raw.venueId, role: raw.role, name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "Untitled event" });
  }
  return { events: [...byId.values()], hasMembershipHistory: payload.hasMembershipHistory };
}

function readLegacyEvents(userSub: string): LegacyOwnerEvent[] {
  const prefix = legacyPrefix(userSub);
  const found: LegacyOwnerEvent[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const venueId = key.slice(prefix.length);
    const eventId = localStorage.getItem(key);
    if (isUuid(eventId) && isUuid(venueId)) found.push({ eventId, venueId });
  }
  return found;
}

export function EventProvider({ children }: { children: ReactNode }) {
  const api = useApiTarget();
  const userSub = api.mode === "aws" ? api.userSub : null;
  const [status, setStatus] = useState<EventStatus>(api.mode === "local" ? "ready" : "loading");
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [legacyEvents, setLegacyEvents] = useState<LegacyOwnerEvent[]>([]);
  const [reload, setReload] = useState(0);
  /** Set after a successful explicit create/reconnect, so the result is used even before /me/events lists it. */
  const [confirmed, setConfirmed] = useState<EventSummary | null>(null);

  useEffect(() => {
    setError(null);
    setEvents([]);
    setSelectedId(null);
    if (api.mode === "local") {
      setStatus("ready");
      return;
    }
    if (!userSub) {
      setConfirmed(null);
      setStatus("signed_out");
      return;
    }
    let alive = true;
    setStatus("loading");
    setLegacyEvents(readLegacyEvents(userSub));
    void (async () => {
      try {
        const response = await api.request("/me/events", { headers: { Accept: "application/json" } });
        const payload: unknown = await response.json().catch(() => null);
        if (!alive) return;
        if (response.status === 401) throw new Error("The AWS API did not accept the sign-in. Sign out and sign in again.");
        if (!response.ok) throw new Error(apiErrorMessage(payload, `Could not list your events (HTTP ${response.status}).`));
        const parsed = parseEvents(payload);
        if (!parsed) throw new Error("The AWS API returned an unexpected /me/events response.");

        const list = [...parsed.events];
        // An event this tab just created or reconnected (the PUT proved ownership) stays usable for the
        // session even if the deployed API does not list owner events yet. It is not remembered across reloads.
        if (confirmed && confirmed.eventId && !list.some((e) => e.eventId === confirmed.eventId)) list.push(confirmed);

        const key = selectionKey(userSub);
        const remembered = localStorage.getItem(key);
        const stillValid = remembered && list.some((e) => e.eventId === remembered) ? remembered : null;
        if (remembered && !stillValid) localStorage.removeItem(key);
        localStorage.removeItem(OLD_COORDINATOR_KEY(userSub));

        setEvents(list);
        if (list.length === 1) {
          setSelectedId(list[0].eventId);
          localStorage.setItem(key, list[0].eventId);
          setStatus("ready");
        } else if (list.length > 1) {
          setSelectedId(stillValid);
          setStatus(stillValid ? "ready" : "choose");
        } else {
          setStatus(parsed.hasMembershipHistory ? "revoked" : "no_event");
        }
      } catch (caught) {
        if (!alive) return;
        setError(caught instanceof Error ? caught.message : "Could not list your events.");
        setStatus("error");
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api.mode, userSub, reload]);

  const selectEvent = useCallback((eventId: string) => {
    if (!userSub || !events.some((e) => e.eventId === eventId)) return;
    localStorage.setItem(selectionKey(userSub), eventId);
    setSelectedId(eventId);
    setStatus("ready");
  }, [userSub, events]);

  const switchEvent = useCallback(() => {
    if (!userSub || events.length < 2) return;
    localStorage.removeItem(selectionKey(userSub));
    setSelectedId(null);
    setStatus("choose");
  }, [userSub, events.length]);

  const refresh = useCallback(() => setReload((n) => n + 1), []);

  const putEvent = useCallback(async (eventId: string, venueId: string, name: string): Promise<string | null> => {
    const response = await api.request(`/events/${encodeURIComponent(eventId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim().slice(0, 120), venueId }),
    });
    if (response.ok) return null;
    const payload: unknown = await response.json().catch(() => null);
    if (response.status === 401) return "The AWS API did not accept the sign-in. Sign in again.";
    return apiErrorMessage(payload, `The AWS API refused the event (HTTP ${response.status}).`);
  }, [api]);

  const createOwnerEvent = useCallback(async (name: string) => {
    if (!userSub) return "Sign in first.";
    if (status !== "no_event" && status !== "choose" && status !== "ready") return "Your events are still loading.";
    if (!name.trim()) return "Give the event a name.";
    const eventId = crypto.randomUUID();
    const venueId = crypto.randomUUID();
    const problem = await putEvent(eventId, venueId, name);
    if (problem) return problem;
    localStorage.setItem(selectionKey(userSub), eventId);
    setConfirmed({ eventId, venueId, name: name.trim(), role: "owner" });
    refresh();
    return null;
  }, [userSub, status, putEvent, refresh]);

  const reconnectLegacyEvent = useCallback(async (legacy: LegacyOwnerEvent) => {
    if (!userSub) return "Sign in first.";
    // Re-reading an event the same owner already holds is idempotent and backfills its owner index (PR #22).
    const problem = await putEvent(legacy.eventId, legacy.venueId, "Wedding");
    if (problem) return problem;
    localStorage.setItem(selectionKey(userSub), legacy.eventId);
    setConfirmed({ eventId: legacy.eventId, venueId: legacy.venueId, name: "Wedding", role: "owner" });
    refresh();
    return null;
  }, [userSub, putEvent, refresh]);

  const event = api.mode === "local" ? LOCAL_EVENT : events.find((e) => e.eventId === selectedId) ?? null;
  const value = useMemo<EventContextValue>(() => ({
    status: api.mode === "local" ? "ready" : status,
    source: api.mode,
    event: status === "ready" || api.mode === "local" ? event : null,
    events,
    error,
    legacyEvents,
    selectEvent,
    switchEvent,
    refresh,
    createOwnerEvent,
    reconnectLegacyEvent,
  }), [api.mode, status, event, events, error, legacyEvents, selectEvent, switchEvent, refresh, createOwnerEvent, reconnectLegacyEvent]);

  return <EventContext.Provider value={value}>{children}</EventContext.Provider>;
}

export function useEventContext(): EventContextValue {
  const value = useContext(EventContext);
  if (!value) throw new Error("useEventContext must be used inside <EventProvider>");
  return value;
}

/** The selected event's ID, or null while none is resolved. Event-scoped stores load nothing while it is null. */
export function useEventId(): string | null {
  return useEventContext().event?.eventId ?? null;
}
