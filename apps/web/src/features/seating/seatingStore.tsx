import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useGuestStore } from "../guests/guestStore";
import { useVenueStore } from "../venue/venueStore";
import { buildOptimizationRequest, runOptimization, type OptimizationMode, type OptimizationPhase, type OptimizationResult } from "./optimizerClient";

export type OptimizationUiStatus = "idle" | "submitting" | "running" | "completed" | "error";
interface SeatingOptimizationStore { result: OptimizationResult | null; status: OptimizationUiStatus; error: string | null; mode: OptimizationMode; isStale: boolean; setMode: (mode: OptimizationMode) => void; generate: () => Promise<void>; clearResult: () => void; }
const SeatingOptimizationContext = createContext<SeatingOptimizationStore | null>(null);

export function SeatingOptimizationProvider({ children }: { children: ReactNode }) {
  const { venue } = useVenueStore();
  const { guests, eventId } = useGuestStore();
  const [result, setResult] = useState<OptimizationResult | null>(null);
  const [resultSignature, setResultSignature] = useState<string | null>(null);
  const [status, setStatus] = useState<OptimizationUiStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<OptimizationMode>("mixed");
  const inputSignature = useMemo(() => venue ? JSON.stringify({ eventId, venue, guests, mode }) : "", [eventId, venue, guests, mode]);
  const isStale = result !== null && resultSignature !== inputSignature;

  const generate = useCallback(async () => {
    if (!venue) { setError("Load a venue before generating seating."); setStatus("error"); return; }
    if (!guests.some((guest) => guest.status === "active")) { setError("Import at least one attending guest before generating seating."); setStatus("error"); return; }
    if (venue.tables.length === 0) { setError("Add at least one table to the venue before generating seating."); setStatus("error"); return; }
    setError(null); setStatus("submitting");
    try {
      const request = buildOptimizationRequest({ eventId, venue, guests, mode, existingAssignments: result?.assignments ?? [] });
      const nextResult = await runOptimization(request, (phase: OptimizationPhase) => setStatus(phase === "accepted" ? "submitting" : "running"));
      setResult(nextResult); setResultSignature(inputSignature); setStatus("completed");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The seating optimizer could not complete this run."); setStatus("error"); }
  }, [venue, guests, eventId, mode, result, inputSignature]);

  const clearResult = useCallback(() => { setResult(null); setResultSignature(null); setStatus("idle"); setError(null); }, []);
  const value = useMemo(() => ({ result, status, error, mode, isStale, setMode, generate, clearResult }), [result, status, error, mode, isStale, generate, clearResult]);
  return <SeatingOptimizationContext.Provider value={value}>{children}</SeatingOptimizationContext.Provider>;
}
export function useSeatingOptimization(): SeatingOptimizationStore { const store = useContext(SeatingOptimizationContext); if (!store) throw new Error("useSeatingOptimization must be used inside <SeatingOptimizationProvider>"); return store; }
