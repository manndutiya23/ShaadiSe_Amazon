/**
 * Guest domain types for the web app.
 *
 * Mirrors packages/contracts/schemas/guest.schema.json. The schema stays the
 * source of truth; replace this with imports from @shaadise/contracts once
 * that package exports types. Guests carry an `ageGroup` only: numeric age is
 * never collected, imported or stored.
 */

export const AGE_GROUPS = ["child", "adult", "elderly"] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];

export const DIETARY_PREFERENCES = ["vegetarian", "non_vegetarian", "jain", "vegan"] as const;
export type DietaryPreference = (typeof DIETARY_PREFERENCES)[number];

export const GUEST_STATUSES = ["active", "cancelled"] as const;
export type GuestStatus = (typeof GUEST_STATUSES)[number];

/**
 * PROPOSED FIELD, NOT IN THE SHARED SCHEMA YET.
 * `gender` is used only to pick the 3D figurine style. It has been proposed to
 * Mann as an optional guest field; until guest.schema.json includes it, it
 * lives only in this browser's mock data and must not be sent to the API.
 */
export const GENDERS = ["female", "male", "unspecified"] as const;
export type Gender = (typeof GENDERS)[number];

export interface GuestRelationship {
  guestId: string;
  relationship: string;
}

export interface GuestAccessibility {
  mobilityAssistance?: boolean;
  wheelchairAccess?: boolean;
  notes?: string;
}

export interface Guest {
  id: string;
  eventId: string;
  fullName: string;
  ageGroup: AgeGroup;
  familyGroupId: string;
  relationshipToCouple: string;
  relationshipToGuests: GuestRelationship[];
  dietaryPreference: DietaryPreference;
  accessibility?: GuestAccessibility;
  preferredCompanionIds?: string[];
  mustNotSitWithGuestIds?: string[];
  guardianGuestId?: string;
  isVip?: boolean;
  notes?: string;
  status: GuestStatus;
  /** Proposed, see GENDERS. */
  gender?: Gender;
  createdAt: string;
  updatedAt: string;
}

export const AGE_GROUP_LABELS: Record<AgeGroup, string> = { child: "Child", adult: "Adult", elderly: "Elderly" };
export const DIETARY_LABELS: Record<DietaryPreference, string> = {
  vegetarian: "Vegetarian",
  non_vegetarian: "Non-veg",
  jain: "Jain",
  vegan: "Vegan",
};
export const GENDER_LABELS: Record<Gender, string> = { female: "Female", male: "Male", unspecified: "Unspecified" };
