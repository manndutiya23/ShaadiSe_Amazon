import type { Context, Hono } from "hono";
import type { AppEnv } from "../app.js";

type OptimizationRunStatus = "accepted" | "running" | "completed" | "failed";

type OptimizationRun = {
  optimizationRunId: string;
  eventId: string;
  status: OptimizationRunStatus;
  createdAt: string;
  updatedAt: string;
  result?: Record<string, unknown>;
  error?: { code: string; message: string };
};

export type OptimizationRequest = Record<string, unknown> & {
  schemaVersion: "1.0";
  optimizationRunId: string;
  eventId: string;
  guests: unknown[];
  venue: Record<string, unknown>;
  existingAssignments: unknown[];
};

export type OptimizationRouteOptions = {
  optimizerBaseUrl?: string;
  timeoutMs?: number;
  maxRuns?: number;
  fetcher?: typeof fetch;
  now?: () => Date;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isOptimizationRequest(value: unknown, eventId: string): value is OptimizationRequest {
  if (
    !isRecord(value) ||
    value.schemaVersion !== "1.0" ||
    typeof value.optimizationRunId !== "string" ||
    value.optimizationRunId.length === 0 ||
    value.eventId !== eventId ||
    typeof value.venueId !== "string" ||
    !Array.isArray(value.guests) ||
    !isRecord(value.venue) ||
    value.venue.id !== value.venueId ||
    value.venue.eventId !== eventId ||
    !Array.isArray(value.venue.tables) ||
    !Array.isArray(value.constraints) ||
    !Array.isArray(value.existingAssignments) ||
    typeof value.mode !== "string"
  ) {
    return false;
  }

  return value.guests.every(
    (guest) =>
      isRecord(guest) &&
      typeof guest.id === "string" &&
      ["active", "cancelled"].includes(String(guest.status)),
  );
}

export function isOptimizationResult(
  value: unknown,
  expected: { optimizationRunId: string; eventId: string },
): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    value.schemaVersion === "1.0" &&
    value.optimizationRunId === expected.optimizationRunId &&
    value.eventId === expected.eventId &&
    ["completed", "infeasible", "failed"].includes(String(value.status)) &&
    Array.isArray(value.assignments) &&
    Array.isArray(value.violations) &&
    Array.isArray(value.explanations) &&
    Array.isArray(value.changedGuestIds) &&
    typeof value.generatedAt === "string"
  );
}

/**
 * The Python service validates the full shared schemas. Node also checks the
 * invariants that protect the product from displaying an internally
 * contradictory seating proposal.
 */
export function hasValidAssignments(
  request: OptimizationRequest,
  result: Record<string, unknown>,
): boolean {
  const activeGuestIds = new Set(
    request.guests
      .filter((guest): guest is Record<string, unknown> => isRecord(guest) && guest.status === "active")
      .map((guest) => String(guest.id)),
  );
  const venueTables = request.venue.tables;
  if (!Array.isArray(venueTables)) return false;

  const tablesById = new Map<string, Record<string, unknown>>();
  for (const table of venueTables) {
    if (
      !isRecord(table) ||
      typeof table.id !== "string" ||
      !Number.isInteger(table.capacity) ||
      Number(table.capacity) < 1 ||
      !Array.isArray(table.chairs)
    ) {
      return false;
    }
    if (tablesById.has(table.id)) return false;
    tablesById.set(table.id, table);
  }

  const assignedGuests = new Set<string>();
  const assignedChairs = new Set<string>();
  const tableOccupancy = new Map<string, number>();

  for (const assignment of result.assignments as unknown[]) {
    if (
      !isRecord(assignment) ||
      typeof assignment.guestId !== "string" ||
      typeof assignment.tableId !== "string" ||
      !activeGuestIds.has(assignment.guestId) ||
      assignedGuests.has(assignment.guestId)
    ) {
      return false;
    }

    const table = tablesById.get(assignment.tableId);
    if (!table) return false;

    assignedGuests.add(assignment.guestId);
    const occupancy = (tableOccupancy.get(assignment.tableId) ?? 0) + 1;
    if (occupancy > Number(table.capacity)) return false;
    tableOccupancy.set(assignment.tableId, occupancy);

    if (assignment.chairId !== undefined) {
      if (typeof assignment.chairId !== "string" || assignedChairs.has(assignment.chairId)) {
        return false;
      }
      const chairExists = (table.chairs as unknown[]).some(
        (chair) => isRecord(chair) && chair.id === assignment.chairId,
      );
      if (!chairExists) return false;
      assignedChairs.add(assignment.chairId);
    }
  }

  return true;
}

export function hasPreservedLockedAssignments(
  request: OptimizationRequest,
  result: Record<string, unknown>,
): boolean {
  const guestsById = new Map<string, Record<string, unknown>>();
  for (const guest of request.guests) {
    if (isRecord(guest) && typeof guest.id === "string") {
      guestsById.set(guest.id, guest);
    }
  }
  const tables = request.venue.tables;
  if (!Array.isArray(tables)) return false;

  const tablesById = new Map<string, Record<string, unknown>>();
  for (const table of tables) {
    if (isRecord(table) && typeof table.id === "string") {
      tablesById.set(table.id, table);
    }
  }
  const assignmentsByGuest = new Map<string, Record<string, unknown>>();
  for (const assignment of result.assignments as unknown[]) {
    if (isRecord(assignment) && typeof assignment.guestId === "string") {
      assignmentsByGuest.set(assignment.guestId, assignment);
    }
  }
  const overflowGuests = new Set<string>();

  for (const violation of result.violations as unknown[]) {
    if (isRecord(violation) && violation.code === "LOCKED_OVER_CAPACITY" && Array.isArray(violation.affectedGuestIds)) {
      for (const guestId of violation.affectedGuestIds) {
        if (typeof guestId === "string") overflowGuests.add(guestId);
      }
    }
  }

  for (const existing of request.existingAssignments) {
    if (
      !isRecord(existing) ||
      typeof existing.guestId !== "string" ||
      typeof existing.tableId !== "string"
    ) {
      continue;
    }

    const table = tablesById.get(existing.tableId);
    const guest = guestsById.get(existing.guestId);
    if (!table || !guest || guest.status !== "active") continue;

    const chairLocked =
      typeof existing.chairId === "string" &&
      Array.isArray(table.chairs) &&
      table.chairs.some((chair) => isRecord(chair) && chair.id === existing.chairId && chair.locked === true);
    const isLocked = existing.locked === true || table.locked === true || chairLocked;
    if (!isLocked || overflowGuests.has(existing.guestId)) continue;

    const returned = assignmentsByGuest.get(existing.guestId);
    if (
      !returned ||
      returned.tableId !== existing.tableId ||
      returned.chairId !== existing.chairId ||
      returned.locked !== existing.locked ||
      returned.source !== existing.source
    ) {
      return false;
    }
  }

  return true;
}

function errorResponse(
  context: Context<AppEnv>,
  status: 400 | 404 | 503,
  code: string,
  message: string,
) {
  const requestId = context.get("requestId");
  return context.json(
    { error: { code, message, details: [] }, requestId },
    status,
    { "X-Request-Id": requestId },
  );
}

class InMemoryOptimizationRunStore {
  private readonly runs = new Map<string, OptimizationRun>();

  constructor(private readonly maxRuns: number) {}

  get(eventId: string, runId: string): OptimizationRun | undefined {
    return this.runs.get(this.key(eventId, runId));
  }

  create(run: OptimizationRun): boolean {
    const key = this.key(run.eventId, run.optimizationRunId);
    if (this.runs.has(key)) return true;

    if (this.runs.size >= this.maxRuns) {
      const terminal = [...this.runs.entries()].find(
        ([, item]) => item.status === "completed" || item.status === "failed",
      );
      if (terminal) this.runs.delete(terminal[0]);
    }

    if (this.runs.size >= this.maxRuns) return false;
    this.runs.set(key, run);
    return true;
  }

  update(eventId: string, runId: string, patch: Partial<OptimizationRun>): void {
    const key = this.key(eventId, runId);
    const current = this.runs.get(key);
    if (current) this.runs.set(key, { ...current, ...patch });
  }

  private key(eventId: string, runId: string): string {
    return `${eventId}:${runId}`;
  }
}

class OptimizerInvocationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "OptimizerInvocationError";
  }
}

/**
 * Local C3 adapter: Node calls FastAPI and keeps run state in process memory.
 * This route is mounted only by the local server. The AWS Lambda application
 * remains the plain app and will use Step Functions with durable storage in C4.
 */
export function registerOptimizationRoutes(
  api: Hono<AppEnv>,
  options: OptimizationRouteOptions = {},
): void {
  const optimizerBaseUrl =
    options.optimizerBaseUrl ?? process.env.OPTIMIZER_BASE_URL ?? "http://127.0.0.1:8000";
  const timeoutMs = options.timeoutMs ?? 30_000;
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? (() => new Date());
  const store = new InMemoryOptimizationRunStore(options.maxRuns ?? 500);

  async function callOptimizer(request: OptimizationRequest): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response: Response;
      try {
        response = await fetcher(`${optimizerBaseUrl.replace(/\/$/, "")}/v1/optimize`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) {
          throw new OptimizerInvocationError(
            "OPTIMIZER_TIMEOUT",
            "The seating optimizer did not respond before the request timed out.",
          );
        }
        throw new OptimizerInvocationError(
          "OPTIMIZER_UNAVAILABLE",
          "The seating optimizer could not be reached.",
        );
      }

      if (response.status === 400) {
        throw new OptimizerInvocationError(
          "OPTIMIZER_VALIDATION_ERROR",
          "The optimizer rejected the request. Check the guest, venue and constraint data.",
        );
      }
      if (!response.ok) {
        throw new OptimizerInvocationError(
          "OPTIMIZER_FAILED",
          "The seating optimizer could not complete this run.",
        );
      }

      const result: unknown = await response.json().catch(() => null);
      if (
        !isOptimizationResult(result, {
          optimizationRunId: request.optimizationRunId,
          eventId: request.eventId,
        })
      ) {
        throw new OptimizerInvocationError(
          "OPTIMIZER_INVALID_RESPONSE",
          "The optimizer returned a result that did not match the expected contract.",
        );
      }
      if (!hasValidAssignments(request, result)) {
        throw new OptimizerInvocationError(
          "OPTIMIZER_INVALID_ASSIGNMENTS",
          "The optimizer returned assignments that violate guest, chair or table-capacity rules.",
        );
      }
      if (!hasPreservedLockedAssignments(request, result)) {
        throw new OptimizerInvocationError(
          "OPTIMIZER_LOCK_NOT_PRESERVED",
          "The optimizer changed an existing locked guest, table or chair assignment.",
        );
      }
      return result;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function execute(request: OptimizationRequest): Promise<void> {
    const { eventId, optimizationRunId } = request;
    store.update(eventId, optimizationRunId, {
      status: "running",
      updatedAt: now().toISOString(),
    });

    try {
      const result = await callOptimizer(request);
      store.update(eventId, optimizationRunId, {
        status: "completed",
        result,
        updatedAt: now().toISOString(),
      });
    } catch (error) {
      const safeError =
        error instanceof OptimizerInvocationError
          ? { code: error.code, message: error.message }
          : {
              code: "OPTIMIZER_FAILED",
              message: "The seating optimizer could not complete this run.",
            };
      console.error(
        JSON.stringify({
          level: "error",
          event: "optimization_run_failed",
          eventId,
          optimizationRunId,
          errorName: error instanceof Error ? error.name : "UnknownError",
        }),
      );
      store.update(eventId, optimizationRunId, {
        status: "failed",
        error: safeError,
        updatedAt: now().toISOString(),
      });
    }
  }

  api.post("/events/:eventId/optimizations", async (context) => {
    const eventId = context.req.param("eventId");
    const body: unknown = await context.req.json().catch(() => null);

    if (!isOptimizationRequest(body, eventId)) {
      return errorResponse(
        context,
        400,
        "VALIDATION_ERROR",
        "The request must contain a valid OptimizationRequest for this event.",
      );
    }

    const request = body;
    const { optimizationRunId } = request;
    const statusUrl = `/events/${encodeURIComponent(eventId)}/optimizations/${encodeURIComponent(optimizationRunId)}`;
    const existing = store.get(eventId, optimizationRunId);

    if (!existing) {
      const timestamp = now().toISOString();
      const created = store.create({
        optimizationRunId,
        eventId,
        status: "accepted",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      if (!created) {
        return errorResponse(
          context,
          503,
          "OPTIMIZATION_CAPACITY_REACHED",
          "Too many optimization runs are active in this local service. Try again after one finishes.",
        );
      }
      void execute(request);
    }

    return context.json(
      {
        optimizationRunId,
        eventId,
        status: existing?.status ?? "accepted",
        statusUrl,
      },
      202,
      { Location: statusUrl },
    );
  });

  api.get("/events/:eventId/optimizations/:runId", (context) => {
    const eventId = context.req.param("eventId");
    const runId = context.req.param("runId");
    const run = store.get(eventId, runId);

    if (!run) {
      return errorResponse(
        context,
        404,
        "NOT_FOUND",
        "The requested optimization run was not found.",
      );
    }

    return context.json(run);
  });
}
