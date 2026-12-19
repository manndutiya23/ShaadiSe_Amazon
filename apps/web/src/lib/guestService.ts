import type { Guest } from "../domain/guest";

/**
 * Guest persistence boundary. The live path (presigned S3 upload, ingestion
 * Lambda, DynamoDB) belongs to the API workstream; until it exists this mock
 * keeps the list in localStorage and the UI says so.
 */
export interface GuestService {
  readonly mode: "mock" | "live";
  getGuests(eventId: string): Promise<Guest[]>;
  saveGuests(eventId: string, guests: Guest[]): Promise<Guest[]>;
}

const STORAGE_KEY = "shaadise.web.guests.v1";

export const mockGuestService: GuestService = {
  mode: "mock",
  async getGuests() {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return [];
    try {
      return JSON.parse(stored) as Guest[];
    } catch {
      localStorage.removeItem(STORAGE_KEY);
      return [];
    }
  },
  async saveGuests(_eventId, guests) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(guests));
    return guests;
  },
};

export const guestService: GuestService = mockGuestService;
