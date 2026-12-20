/**
 * Mirrors packages/contracts/schemas/seating-constraint.schema.json (hand-copied until the contracts
 * package exports types). Meanings follow the optimizer's documented assumptions in
 * services/optimizer/app/constraints/resolve.py and app/solver/spatial.py.
 */

export const CONSTRAINT_TYPES = [
  "keep_together",
  "keep_apart",
  "near_entrance",
  "near_stage",
  "accessible_route",
  "avoid_activity_area",
  "family_proximity",
  "dietary_grouping",
  "age_preference",
] as const;
export type ConstraintType = (typeof CONSTRAINT_TYPES)[number];

/** `relationship_group` exists in the schema but the optimizer does not apply it yet, so the UI never offers it. */
export type ConstraintSubjectType = "guest" | "family_group" | "relationship_group";
export type ConstraintPriority = "must" | "prefer" | "low";
export type ConstraintSource = "manual" | "ai" | "preset" | "system";
export type ConstraintStatus = "pending_approval" | "active" | "rejected" | "disabled";

export interface SeatingConstraint {
  id: string;
  eventId: string;
  type: ConstraintType;
  subjectType: ConstraintSubjectType;
  subjectIds: string[];
  targetObjectId?: string;
  priority: ConstraintPriority;
  source: ConstraintSource;
  status: ConstraintStatus;
  description: string;
  parameters?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ConstraintTypeInfo {
  label: string;
  help: string;
  /** Which venue object types the optimizer uses when no target is picked. */
  defaultTargets?: string[];
  /** Spatial rules take an optional distance in metres. */
  distanceKey?: "maxDistanceMeters" | "minDistanceMeters";
  /** Needs at least this many subjects to mean anything. */
  minSubjects: number;
  /** Dietary / age grouping take a together/separate mode. */
  hasGroupingMode?: boolean;
}

export const CONSTRAINT_INFO: Record<ConstraintType, ConstraintTypeInfo> = {
  keep_together: { label: "Seat together", help: "Everyone selected sits at one table.", minSubjects: 1 },
  keep_apart: { label: "Keep apart", help: "The selected guests or families never share a table.", minSubjects: 2 },
  near_entrance: { label: "Near the entrance", help: "Close to the entrance (or the object you pick).", defaultTargets: ["entrance"], distanceKey: "maxDistanceMeters", minSubjects: 1 },
  near_stage: { label: "Near the stage or mandap", help: "Close to the stage or mandap (or the object you pick).", defaultTargets: ["stage", "mandap"], distanceKey: "maxDistanceMeters", minSubjects: 1 },
  accessible_route: { label: "On an accessible route", help: "Close to an entrance, exit or walkway, for easy access.", defaultTargets: ["entrance", "exit", "walkway"], distanceKey: "maxDistanceMeters", minSubjects: 1 },
  avoid_activity_area: { label: "Away from the dance floor", help: "Away from the dance floor (or the object you pick).", defaultTargets: ["dance_floor"], distanceKey: "minDistanceMeters", minSubjects: 1 },
  family_proximity: { label: "Families sit near each other", help: "The selected families sit at tables close to each other.", distanceKey: "maxDistanceMeters", minSubjects: 2 },
  dietary_grouping: { label: "Group by diet", help: "Guests with the same diet share tables (or are kept separate).", minSubjects: 1, hasGroupingMode: true },
  age_preference: { label: "Group by age", help: "Guests of the same age group share tables (or are kept separate).", minSubjects: 1, hasGroupingMode: true },
};

export const PRIORITY_LABELS: Record<ConstraintPriority, string> = {
  must: "Must",
  prefer: "Prefer",
  low: "Nice to have",
};
