import { useMemo } from "react";
import type { Guest } from "../../domain/guest";
import type { Chair, SeatingTable, Venue } from "../../domain/venue";
import { useGuestStore } from "../guests/guestStore";
import { useVenueStore } from "../venue/venueStore";

/**
 * PREVIEW SEATING, NOT THE OPTIMIZER.
 *
 * A simple, deterministic placeholder so the venue can show guests before the
 * optimizer is connected: families are placed largest first into the first
 * table with room (first-fit decreasing), and split across tables only when no
 * single table can hold them. It ignores every seating preference and
 * constraint, and must always be labelled as a preview in the UI. Replace it
 * with real seating assignments once the optimizer result reaches the web app.
 */
export interface SeatedGuest {
  guest: Guest;
  table: SeatingTable;
  chair: Chair;
}

export interface PreviewSeating {
  seated: SeatedGuest[];
  byTable: Map<string, SeatedGuest[]>;
  unseated: Guest[];
}

export function buildPreviewSeating(venue: Venue, guests: Guest[]): PreviewSeating {
  const families = new Map<string, Guest[]>();
  for (const guest of guests) {
    if (guest.status !== "active") continue;
    const family = families.get(guest.familyGroupId);
    if (family) family.push(guest);
    else families.set(guest.familyGroupId, [guest]);
  }
  // Stable sort: larger families first, file order among equals.
  const ordered = [...families.values()].sort((a, b) => b.length - a.length);

  const tables = venue.tables.filter((t) => t.chairs.length > 0);
  const free = tables.map((t) => t.chairs.length);
  const byTable = new Map<string, SeatedGuest[]>(tables.map((t) => [t.id, []]));
  const seated: SeatedGuest[] = [];
  const unseated: Guest[] = [];

  const seat = (tableIndex: number, guest: Guest) => {
    const table = tables[tableIndex];
    const list = byTable.get(table.id)!;
    const entry = { guest, table, chair: table.chairs[list.length] };
    list.push(entry);
    seated.push(entry);
    free[tableIndex] -= 1;
  };

  for (const family of ordered) {
    const whole = free.findIndex((n) => n >= family.length);
    if (whole >= 0) {
      for (const guest of family) seat(whole, guest);
      continue;
    }
    // Too big for any one table: fill the roomiest tables first.
    for (const guest of family) {
      let best = -1;
      for (let i = 0; i < free.length; i += 1) if (free[i] > 0 && (best < 0 || free[i] > free[best])) best = i;
      if (best < 0) unseated.push(guest);
      else seat(best, guest);
    }
  }
  return { seated, byTable, unseated };
}

/** Preview seating for the current venue and guest list. */
export function usePreviewSeating(): PreviewSeating | null {
  const { venue } = useVenueStore();
  const { guests } = useGuestStore();
  return useMemo(() => (venue && guests.length > 0 ? buildPreviewSeating(venue, guests) : null), [venue, guests]);
}
