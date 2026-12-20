import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Guest } from "../../domain/guest";
import { useApiTarget } from "../../lib/apiTarget";
import { createGuest, importGuestCsv, listGuests, updateGuest, type CsvImportInput, type ImportCounts } from "../../lib/awsEventApi";
import { useEventContext } from "../../lib/eventContext";
import { guestService } from "../../lib/guestService";

type GuestState = "loading" | "ready" | "saving" | "error";
export type CsvImportPhase = "reserving" | "uploading" | "processing";

interface GuestStore {
  guests: Guest[];
  state: GuestState;
  error: string | null;
  /** "live": the deployed API for the selected event. "mock": this browser (local mode). */
  serviceMode: "mock" | "live";
  eventId: string;
  /** Guest changes and imports are owner-only on the API. */
  canEdit: boolean;
  /** Local mode: adds to the list, or replaces it. Resolves once stored. */
  importGuests: (incoming: Guest[], mode: "append" | "replace") => Promise<boolean>;
  /** AWS mode: append-only server import of the raw CSV. */
  importCsv: (input: CsvImportInput, onPhase?: (phase: CsvImportPhase) => void) => Promise<ImportCounts | null>;
  /** Local mode only; the API cancels guests one by one and keeps them for history. */
  clearGuests: () => Promise<boolean>;
  /** Adds the guest, or replaces the one with the same id. */
  saveGuest: (guest: Guest) => Promise<boolean>;
}

const GuestContext = createContext<GuestStore | null>(null);

/** Mounted by App only once the event context has a selected event (and remounted when it changes). */
export function GuestProvider({ children }: { children: ReactNode }) {
  const api = useApiTarget();
  const { event, source } = useEventContext();
  if (!event) throw new Error("GuestProvider needs a selected event");
  const eventId = event.eventId;
  const aws = source === "aws";
  const [guests, setGuests] = useState<Guest[]>([]);
  const [state, setState] = useState<GuestState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    setState("loading");
    (aws ? listGuests(api.request, eventId) : guestService.getGuests(eventId))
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
    // api.request changes on token refresh; the event decides what to load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aws, eventId, reload]);

  const persistLocal = useCallback(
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
    async (incoming: Guest[], mode: "append" | "replace") => {
      if (aws) {
        setError("Upload the CSV file to import guests on the AWS API.");
        return false;
      }
      return persistLocal(mode === "replace" ? incoming : [...guests, ...incoming]);
    },
    [aws, guests, persistLocal],
  );

  const importCsv = useCallback(
    async (input: CsvImportInput, onPhase?: (phase: CsvImportPhase) => void) => {
      setState("saving");
      setError(null);
      try {
        const { counts } = await importGuestCsv(api.request, eventId, input, onPhase);
        setGuests(await listGuests(api.request, eventId));
        setState("ready");
        return counts ?? { totalRows: 0, imported: 0, skippedDuplicates: 0, invalid: 0, warnings: 0 };
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        // The import may have written rows before failing; reload to show what the API has.
        setReload((n) => n + 1);
        return null;
      }
    },
    [api.request, eventId],
  );

  const clearGuests = useCallback(async () => (aws ? false : persistLocal([])), [aws, persistLocal]);

  const saveGuest = useCallback(
    async (guest: Guest) => {
      const exists = guests.some((g) => g.id === guest.id);
      if (!aws) return persistLocal(exists ? guests.map((g) => (g.id === guest.id ? guest : g)) : [...guests, guest]);
      setState("saving");
      try {
        const saved = exists ? await updateGuest(api.request, eventId, guest) : await createGuest(api.request, eventId, guest);
        setGuests((list) => (exists ? list.map((g) => (g.id === guest.id ? saved : g)) : [...list, saved]));
        setError(null);
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        setState("ready");
      }
    },
    [aws, guests, persistLocal, api.request, eventId],
  );

  const canEdit = !aws || event.role === "owner";
  const value = useMemo(
    () => ({ guests, state, error, serviceMode: aws ? ("live" as const) : guestService.mode, eventId, canEdit, importGuests, importCsv, clearGuests, saveGuest }),
    [guests, state, error, aws, eventId, canEdit, importGuests, importCsv, clearGuests, saveGuest],
  );
  return <GuestContext.Provider value={value}>{children}</GuestContext.Provider>;
}

export function useGuestStore(): GuestStore {
  const store = useContext(GuestContext);
  if (!store) throw new Error("useGuestStore must be used inside <GuestProvider>");
  return store;
}
