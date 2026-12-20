import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Guest } from "../../domain/guest";
import { guestService } from "../../lib/guestService";
import { DEMO_EVENT_ID } from "../../mocks/demoVenue";
import { useApiTarget } from "../../lib/apiTarget";
import { ensureAwsEvent } from "../seating/optimizerClient";
import { useVenueStore } from "../venue/venueStore";

type GuestState = "loading" | "ready" | "saving" | "error";

interface GuestStore {
  guests: Guest[];
  state: GuestState;
  error: string | null;
  serviceMode: "mock" | "live";
  eventId: string;
  /** Adds to the list, or replaces it. Resolves once stored. */
  importGuests: (incoming: Guest[], mode: "append" | "replace") => Promise<boolean>;
  clearGuests: () => Promise<boolean>;
  /** Adds the guest, or replaces the one with the same id. */
  saveGuest: (guest: Guest) => Promise<boolean>;
}

const GuestContext = createContext<GuestStore | null>(null);

export function GuestProvider({ children }: { children: ReactNode }) {
  const api = useApiTarget();
  const { venue } = useVenueStore();
  const [eventId, setEventId] = useState(DEMO_EVENT_ID);
  const [eventReady, setEventReady] = useState(api.mode === "local");
  const [guests, setGuests] = useState<Guest[]>([]);
  const [state, setState] = useState<GuestState>("loading");
  const [error, setError] = useState<string | null>(null);

  // Keep the owner-facing guest/invitation APIs on the exact same AWS event
  // ID that the optimizer creates for this signed-in owner and venue.
  useEffect(() => {
    let alive = true;
    if (api.mode === "local") {
      setEventId(DEMO_EVENT_ID);
      setEventReady(true);
      setError(null);
      setState("loading");
      return () => { alive = false; };
    }
    if (!api.userSub) {
      setEventReady(false);
      setError("Sign in to the AWS API first (Overview → API connection).");
      setState("error");
      return () => { alive = false; };
    }
    if (!venue) {
      setEventReady(false);
      setState("loading");
      return () => { alive = false; };
    }

    setEventReady(false);
    setError(null);
    setState("loading");
    void ensureAwsEvent(api.request, {
      userSub: api.userSub,
      venueId: venue.id,
      name: venue.name,
    }).then((awsEventId) => {
      if (!alive) return;
      setEventId(awsEventId);
      setEventReady(true);
    }).catch((caught: unknown) => {
      if (!alive) return;
      setError(caught instanceof Error ? caught.message : "Could not connect to the AWS event.");
      setState("error");
    });
    return () => { alive = false; };
  }, [api.mode, api.userSub, api.request, venue?.id, venue?.name]);

  useEffect(() => {
    if (!eventReady) return;
    let alive = true;
    guestService
      .getGuests(eventId)
      .then((list) => {
        if (!alive) return;
        setGuests(list);
        setState("ready");
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setError(e instanceof Error ? e.message : String(e));
        setState("error");
      });
    return () => {
      alive = false;
    };
  }, [eventId, eventReady]);

  const persist = useCallback(
    async (next: Guest[]) => {
      setState("saving");
      try {
        setGuests(await guestService.saveGuests(eventId, next));
        setError(null);
        setState("ready");
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setState("error");
        return false;
      }
    },
    [eventId],
  );

  const importGuests = useCallback(
    (incoming: Guest[], mode: "append" | "replace") => persist(mode === "replace" ? incoming : [...guests, ...incoming]),
    [guests, persist],
  );
  const clearGuests = useCallback(() => persist([]), [persist]);
  const saveGuest = useCallback(
    (guest: Guest) => persist(guests.some((g) => g.id === guest.id) ? guests.map((g) => (g.id === guest.id ? guest : g)) : [...guests, guest]),
    [guests, persist],
  );

  const value = useMemo(
    () => ({ guests, state, error, serviceMode: guestService.mode, eventId, importGuests, clearGuests, saveGuest }),
    [guests, state, error, eventId, importGuests, clearGuests, saveGuest],
  );
  return <GuestContext.Provider value={value}>{children}</GuestContext.Provider>;
}

export function useGuestStore(): GuestStore {
  const store = useContext(GuestContext);
  if (!store) throw new Error("useGuestStore must be used inside <GuestProvider>");
  return store;
}
