import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Guest } from "../../domain/guest";
import { guestService } from "../../lib/guestService";
import { DEMO_EVENT_ID } from "../../mocks/demoVenue";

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
  const eventId = DEMO_EVENT_ID;
  const [guests, setGuests] = useState<Guest[]>([]);
  const [state, setState] = useState<GuestState>("loading");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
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
  }, [eventId]);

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
