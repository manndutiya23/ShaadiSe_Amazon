import type { Venue } from "../domain/venue";
import { buildDemoVenue } from "../mocks/demoVenue";

/**
 * Venue persistence boundary. Pages talk to this interface only, so the mock
 * can be swapped for the live API (GET/PUT /events/{eventId}/venue) without
 * changing any component.
 */
export interface VenueService {
  readonly mode: "mock" | "live";
  getVenue(eventId: string): Promise<Venue>;
  saveVenue(venue: Venue): Promise<Venue>;
}

const STORAGE_KEY = "shaadise.web.venue.v1";

/** Browser-only mock: keeps the venue in localStorage. No API or AWS involved. */
export const mockVenueService: VenueService = {
  mode: "mock",
  async getVenue() {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      try {
        return JSON.parse(stored) as Venue;
      } catch {
        localStorage.removeItem(STORAGE_KEY);
      }
    }
    return buildDemoVenue();
  },
  async saveVenue(venue) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const saved: Venue = {
      ...venue,
      geometryVersion: venue.geometryVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    return saved;
  },
};

export const venueService: VenueService = mockVenueService;
