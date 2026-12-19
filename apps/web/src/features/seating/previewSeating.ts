import { useMemo } from "react";
import type { Guest } from "../../domain/guest";
import type { Chair, SeatingTable, Venue } from "../../domain/venue";
import { useGuestStore } from "../guests/guestStore";
import { useSeatingOptimization } from "./seatingStore";
import type { OptimizationResult } from "./optimizerClient";
import { useVenueStore } from "../venue/venueStore";

export interface SeatedGuest { guest: Guest; table: SeatingTable; chair: Chair; }
export interface PreviewSeating { seated: SeatedGuest[]; byTable: Map<string, SeatedGuest[]>; unseated: Guest[]; source: "preview" | "optimizer"; optimizerStatus?: OptimizationResult["status"]; }

/** Clearly-labelled fallback used until a current optimizer proposal exists. */
export function buildPreviewSeating(venue: Venue, guests: Guest[]): PreviewSeating {
  const families = new Map<string, Guest[]>();
  for (const guest of guests) { if (guest.status !== "active") continue; const family = families.get(guest.familyGroupId); if (family) family.push(guest); else families.set(guest.familyGroupId, [guest]); }
  const ordered = [...families.values()].sort((a, b) => b.length - a.length);
  const tables = venue.tables.filter((table) => table.chairs.length > 0);
  const free = tables.map((table) => table.chairs.length);
  const byTable = new Map<string, SeatedGuest[]>(tables.map((table) => [table.id, []]));
  const seated: SeatedGuest[] = []; const unseated: Guest[] = [];
  const seat = (tableIndex: number, guest: Guest) => { const table = tables[tableIndex]; const list = byTable.get(table.id)!; const chair = table.chairs[list.length]; if (!chair) { unseated.push(guest); return; } const entry = { guest, table, chair }; list.push(entry); seated.push(entry); free[tableIndex] -= 1; };
  for (const family of ordered) { const whole = free.findIndex((count) => count >= family.length); if (whole >= 0) { for (const guest of family) seat(whole, guest); continue; } for (const guest of family) { let best = -1; for (let index = 0; index < free.length; index += 1) if (free[index] > 0 && (best < 0 || free[index] > free[best])) best = index; if (best < 0) unseated.push(guest); else seat(best, guest); } }
  return { seated, byTable, unseated, source: "preview" };
}

function buildOptimizerSeating(venue: Venue, guests: Guest[], result: OptimizationResult): PreviewSeating {
  const guestsById = new Map(guests.map((guest) => [guest.id, guest]));
  const tablesById = new Map(venue.tables.map((table) => [table.id, table]));
  const byTable = new Map<string, SeatedGuest[]>(venue.tables.map((table) => [table.id, []]));
  const reservedChairIds = new Map<string, Set<string>>();
  for (const assignment of result.assignments) if (assignment.chairId) { const ids = reservedChairIds.get(assignment.tableId) ?? new Set<string>(); ids.add(assignment.chairId); reservedChairIds.set(assignment.tableId, ids); }
  const usedChairIds = new Set<string>(); const seated: SeatedGuest[] = []; const unseated: Guest[] = [];
  for (const assignment of result.assignments) {
    const guest = guestsById.get(assignment.guestId); const table = tablesById.get(assignment.tableId);
    if (!guest || guest.status !== "active" || !table) continue;
    const explicitChair = assignment.chairId ? table.chairs.find((chair) => chair.id === assignment.chairId) : undefined;
    const chair = explicitChair ?? table.chairs.find((candidate) => !usedChairIds.has(candidate.id) && !reservedChairIds.get(table.id)?.has(candidate.id));
    if (!chair || usedChairIds.has(chair.id)) { unseated.push(guest); continue; }
    usedChairIds.add(chair.id); const entry = { guest, table, chair }; seated.push(entry); byTable.get(table.id)?.push(entry);
  }
  const assignedIds = new Set(seated.map((entry) => entry.guest.id));
  for (const guest of guests) if (guest.status === "active" && !assignedIds.has(guest.id) && !unseated.some((item) => item.id === guest.id)) unseated.push(guest);
  return { seated, byTable, unseated, source: "optimizer", optimizerStatus: result.status };
}

export function usePreviewSeating(): PreviewSeating | null {
  const { venue } = useVenueStore(); const { guests } = useGuestStore(); const { result, isStale } = useSeatingOptimization();
  return useMemo(() => { if (!venue || guests.length === 0) return null; if (result && !isStale) return buildOptimizerSeating(venue, guests, result); return buildPreviewSeating(venue, guests); }, [venue, guests, result, isStale]);
}
