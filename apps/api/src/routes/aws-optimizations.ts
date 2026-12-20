import { createHash } from "node:crypto";
import type { Context, Hono } from "hono";
import type { AppEnv } from "../app.js";
import {
  hasPreservedLockedAssignments,
  hasValidAssignments,
  isOptimizationRequest,
  isOptimizationResult,
  type OptimizationRequest,
} from "./optimizations.js";

export type EventRecord = {
  PK: string;
  SK: "META";
  entityType: "EVENT";
  id: string;
  name: string;
  ownerCognitoSub: string;
  status: "draft" | "active" | "archived";
  venueId: string;
  createdAt: string;
  updatedAt: string;
};

export type OptimizationRunRecord = {
  PK: string;
  SK: string;
  entityType: "OPTIMIZATION_RUN";
  eventId: string;
  optimizationRunId: string;
  status: "starting" | "accepted" | "running" | "completed" | "failed";
  requestHash: string;
  snapshotBucket: string;
  snapshotKey: string;
  snapshotSha256: string;
  snapshotVersionId?: string;
  baseSeatingStatus?: "draft" | "review" | "published" | "empty";
  baseSeatingRevisionId?: string;
  baseSeatingRevisionVersion?: number;
  executionArn?: string;
  proposalKey?: string;
  error?: { code: string; message: string };
  createdAt: string;
  updatedAt: string;
};

export type OptimizationProposalRecord = {
  PK: string;
  SK: string;
  entityType: "OPTIMIZATION_PROPOSAL";
  eventId: string;
  optimizationRunId: string;
  result: Record<string, unknown>;
  createdAt: string;
  basedOnSeatingStatus?: "draft" | "review" | "published" | "empty";
  basedOnSeatingRevisionId?: string;
  basedOnSeatingRevisionVersion?: number;
};

export type WorkflowExecution = {
  status: "RUNNING" | "SUCCEEDED" | "FAILED" | "TIMED_OUT" | "ABORTED";
  output?: string;
};

export type PersistedSeatingContext = {
  status: "draft" | "review" | "publishing" | "published" | "invalid";
  revisionId?: string;
  revisionVersion?: number;
  venueGeometryVersion: number;
  assignments: Record<string, unknown>[];
  locks: { familyGroupIds: string[]; tableIds: string[] };
  lockedGuestIds: string[];
};

export type AwsOptimizationDependencies = {
  tableName: string;
  bucketName: string;
  stateMachineArn: string;
  store: {
    getEvent(eventId: string): Promise<EventRecord | null>;
    putEvent(event: EventRecord): Promise<boolean>;
    getMembership(eventId: string, cognitoSub: string): Promise<{ role?: string; status?: string } | null>;
    getRun(eventId: string, runId: string): Promise<OptimizationRunRecord | null>;
    putRun(run: OptimizationRunRecord): Promise<boolean>;
    saveRun(run: OptimizationRunRecord): Promise<void>;
    getProposal(eventId: string, runId: string): Promise<OptimizationProposalRecord | null>;
    getSeatingContext(eventId: string): Promise<PersistedSeatingContext | null>;
    saveProposal(proposal: OptimizationProposalRecord): Promise<void>;
  };
  snapshots: {
    putSnapshot(key: string, body: string): Promise<{ versionId?: string }>;
    getSnapshot(key: string, versionId?: string): Promise<string>;
  };
  workflow: {
    start(input: Record<string, unknown>, executionName: string): Promise<{ executionArn: string }>;
    describe(executionArn: string): Promise<WorkflowExecution>;
  };
  now?: () => Date;
};

type Principal = { sub: string };

const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function getPrincipal(context: Context<AppEnv>): Principal | null {
  // API Gateway's JWT authorizer verifies signature, issuer, audience and expiry
  // before this Lambda is invoked. Never trust identity supplied in JSON/body headers.
  const event = context.env?.event as import("../app.js").ApiGatewayEvent | undefined;
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  return claims && typeof claims.sub === "string" && claims.sub.length > 0
    ? { sub: claims.sub }
    : null;
}

function errorResponse(
  context: Context<AppEnv>,
  status: 400 | 401 | 403 | 404 | 409 | 503,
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

function toPublicEvent(event: EventRecord) {
  return {
    id: event.id,
    name: event.name,
    status: event.status,
    venueId: event.venueId,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
  };
}

function runStatusUrl(eventId: string, runId: string): string {
  return `/events/${encodeURIComponent(eventId)}/optimizations/${encodeURIComponent(runId)}`;
}

async function authorizeEvent(
  context: Context<AppEnv>,
  eventId: string,
  dependencies: AwsOptimizationDependencies,
): Promise<{ principal: Principal; event: EventRecord } | Response> {
  const principal = getPrincipal(context);
  if (!principal) {
    return errorResponse(context, 401, "UNAUTHENTICATED", "Sign in before accessing this event.");
  }

  const event = await dependencies.store.getEvent(eventId);
  if (!event) {
    return errorResponse(context, 404, "NOT_FOUND", "The requested event was not found.");
  }

  if (event.ownerCognitoSub === principal.sub) {
    return { principal, event };
  }

  const membership = await dependencies.store.getMembership(eventId, principal.sub);
  if (membership?.role === "coordinator" && (membership.status === undefined || membership.status === "active")) {
    return { principal, event };
  }

  return errorResponse(context, 403, "FORBIDDEN", "You do not have access to this event.");
}

function isResponse(value: { principal: Principal; event: EventRecord } | Response): value is Response {
  return value instanceof Response;
}

function buildRunResponse(run: OptimizationRunRecord, statusUrl: string) {
  return {
    optimizationRunId: run.optimizationRunId,
    eventId: run.eventId,
    status: run.status === "starting" ? "accepted" : run.status,
    statusUrl,
  };
}

async function failRun(
  dependencies: AwsOptimizationDependencies,
  run: OptimizationRunRecord,
  code: string,
  message: string,
): Promise<OptimizationRunRecord> {
  const updated: OptimizationRunRecord = {
    ...run,
    status: "failed",
    error: { code, message },
    updatedAt: (dependencies.now ?? (() => new Date()))().toISOString(),
  };
  await dependencies.store.saveRun(updated);
  return updated;
}

/**
 * Production AWS routes. The Lambda adapter supplies the original API Gateway
 * event, including validated Cognito JWT claims, through c.env.event.
 *
 * The local C3 routes in local-app.ts remain unchanged and continue to call
 * FastAPI directly with an in-memory store for local development.
 */
export function registerAwsOptimizationRoutes(
  api: Hono<AppEnv>,
  dependencies: AwsOptimizationDependencies,
): void {
  const now = dependencies.now ?? (() => new Date());

  api.put("/events/:eventId", async (context) => {
    const principal = getPrincipal(context);
    if (!principal) {
      return errorResponse(context, 401, "UNAUTHENTICATED", "Sign in before creating an event.");
    }

    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    }

    const body: unknown = await context.req.json().catch(() => null);
    if (
      !isRecord(body) ||
      typeof body.name !== "string" ||
      body.name.trim().length < 1 ||
      body.name.trim().length > 120 ||
      !isUuid(body.venueId)
    ) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "Provide an event name and a valid venue ID.");
    }

    const existing = await dependencies.store.getEvent(eventId);
    if (existing) {
      if (existing.ownerCognitoSub !== principal.sub) {
        return errorResponse(context, 409, "EVENT_ID_CONFLICT", "This event ID is already in use.");
      }
      if (existing.venueId !== body.venueId) {
        return errorResponse(context, 409, "EVENT_VENUE_CONFLICT", "The event is already linked to a different venue.");
      }
      // Idempotently ensure the owner can rediscover this event from /me/events.
      await dependencies.store.putEvent(existing);
      return context.json(toPublicEvent(existing));
    }

    const timestamp = now().toISOString();
    const event: EventRecord = {
      PK: `EVENT#${eventId}`,
      SK: "META",
      entityType: "EVENT",
      id: eventId,
      name: body.name.trim(),
      ownerCognitoSub: principal.sub,
      status: "draft",
      venueId: body.venueId,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    const created = await dependencies.store.putEvent(event);
    if (!created) {
      const winner = await dependencies.store.getEvent(eventId);
      if (winner?.ownerCognitoSub === principal.sub && winner.venueId === body.venueId) {
        return context.json(toPublicEvent(winner));
      }
      return errorResponse(context, 409, "EVENT_ID_CONFLICT", "This event ID is already in use.");
    }

    return context.json(toPublicEvent(event), 201);
  });

  api.get("/events/:eventId", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    }

    const authorization = await authorizeEvent(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;

    return context.json(toPublicEvent(authorization.event));
  });

  api.post("/events/:eventId/optimizations", async (context) => {
    const eventId = context.req.param("eventId");
    if (!isUuid(eventId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event ID must be a UUID.");
    }

    const authorization = await authorizeEvent(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;

    const body: unknown = await context.req.json().catch(() => null);
    if (!isOptimizationRequest(body, eventId) || !isUuid(body.optimizationRunId)) {
      return errorResponse(
        context,
        400,
        "VALIDATION_ERROR",
        "The request must contain a valid OptimizationRequest for this event.",
      );
    }

    let request = body as OptimizationRequest;
    if (authorization.event.status === "archived") {
      return errorResponse(context, 409, "EVENT_ARCHIVED", "Archived events cannot start new optimization runs.");
    }
    if (request.venueId !== authorization.event.venueId) {
      return errorResponse(context, 409, "VENUE_MISMATCH", "The optimization request does not match this event's venue.");
    }

    // Once seating is persisted, it is authoritative over browser-supplied
    // existingAssignments and lock flags. This keeps manual/family/table locks
    // intact through later optimizer runs.
    const seating = await dependencies.store.getSeatingContext(eventId);
    if (seating) {
      if (seating.status === "publishing") {
        return errorResponse(context, 409, "PUBLICATION_IN_PROGRESS", "The seating draft is being published. Retry optimization after publication is resolved.");
      }
      if (seating.status === "invalid") {
        return errorResponse(context, 409, "SEATING_CONTEXT_INVALID", "The active seating revision pointer or its data is invalid.");
      }
      if (seating.venueGeometryVersion !== request.venueGeometryVersion) {
        return errorResponse(context, 409, "VENUE_GEOMETRY_STALE", "The optimizer snapshot does not use the venue geometry version associated with the persisted seating plan.");
      }
      const sourceTables = request.venue.tables as unknown[];
      const tablesById = new Map<string, Record<string, unknown>>();
      for (const table of sourceTables) {
        if (isRecord(table) && typeof table.id === "string") tablesById.set(table.id, table);
      }
      const lockedTableIds = new Set(seating.locks.tableIds);
      if ([...lockedTableIds].some((tableId) => !tablesById.has(tableId))) {
        return errorResponse(context, 409, "SEATING_LOCK_REFERENCE_STALE", "A locked table no longer exists in the supplied venue. Refresh the venue and review the seating draft.");
      }
      const tables = sourceTables.map((table) => {
        if (!isRecord(table) || typeof table.id !== "string") return table;
        return { ...table, locked: table.locked === true || lockedTableIds.has(table.id) };
      });
      const guestsById = new Map<string, Record<string, unknown>>();
      for (const guest of request.guests) {
        if (isRecord(guest) && typeof guest.id === "string") guestsById.set(guest.id, guest);
      }
      const lockedGuestIds = new Set(seating.lockedGuestIds);
      const persistedAssignments: Record<string, unknown>[] = [];
      for (const assignment of seating.assignments) {
        if (!isRecord(assignment) || !isUuid(assignment.guestId) || !isUuid(assignment.tableId) ||
          typeof assignment.locked !== "boolean" ||
          !["optimizer", "manual", "imported"].includes(String(assignment.source))) {
          return errorResponse(context, 409, "SEATING_CONTEXT_INVALID", "A saved seating assignment is invalid. Review the active draft before optimizing.");
        }
        const guest = guestsById.get(assignment.guestId);
        if (!guest) {
          return errorResponse(context, 409, "SEATING_CONTEXT_STALE", "The saved seating plan references a guest missing from the current optimization snapshot.");
        }
        if (guest.status === "cancelled") continue;
        if (guest.status !== "active") {
          return errorResponse(context, 409, "SEATING_CONTEXT_STALE", "The saved seating plan contains a guest with an unsupported status.");
        }
        const table = tablesById.get(assignment.tableId);
        if (!table) return errorResponse(context, 409, "SEATING_CONTEXT_STALE", "The saved seating plan references a table missing from the current venue.");
        if (assignment.chairId !== undefined) {
          if (!isUuid(assignment.chairId) || !Array.isArray(table.chairs) ||
            !table.chairs.some((chair) => isRecord(chair) && chair.id === assignment.chairId)) {
            return errorResponse(context, 409, "SEATING_CONTEXT_STALE", "A saved chair assignment no longer exists in the current venue.");
          }
        }
        persistedAssignments.push({
          ...assignment,
          locked: assignment.locked || lockedGuestIds.has(assignment.guestId),
        });
      }
      const authoritativeRequest: OptimizationRequest = {
        ...request,
        venue: { ...request.venue, tables },
        existingAssignments: persistedAssignments,
      };
      if (!hasValidAssignments(authoritativeRequest, { assignments: persistedAssignments })) {
        return errorResponse(context, 409, "SEATING_CONTEXT_INVALID", "The saved assignments no longer fit the supplied venue. Review or repair the active draft before optimizing.");
      }
      request = authoritativeRequest;
    }

    if (!dependencies.tableName || !dependencies.bucketName || !dependencies.stateMachineArn) {
      return errorResponse(context, 503, "SERVICE_NOT_CONFIGURED", "The optimization service is not configured.");
    }

    const serialized = JSON.stringify(request);
    if (Buffer.byteLength(serialized, "utf8") > MAX_SNAPSHOT_BYTES) {
      return errorResponse(context, 400, "SNAPSHOT_TOO_LARGE", "The optimization snapshot exceeds the 8 MiB limit.");
    }
    const requestHash = createHash("sha256").update(serialized).digest("hex");
    const existing = await dependencies.store.getRun(eventId, request.optimizationRunId);
    if (existing) {
      if (existing.requestHash !== requestHash) {
        return errorResponse(context, 409, "DUPLICATE_RUN_ID", "This optimization run ID was already used for a different request.");
      }
      return context.json(
        buildRunResponse(existing, runStatusUrl(eventId, request.optimizationRunId)),
        202,
        { Location: runStatusUrl(eventId, request.optimizationRunId) },
      );
    }

    const timestamp = now().toISOString();
    const snapshotKey = `events/${eventId}/snapshots/${request.optimizationRunId}.json`;
    const sha256 = createHash("sha256").update(serialized).digest("hex");
    const run: OptimizationRunRecord = {
      PK: `EVENT#${eventId}`,
      SK: `OPTIMIZATION#${request.optimizationRunId}`,
      entityType: "OPTIMIZATION_RUN",
      eventId,
      optimizationRunId: request.optimizationRunId,
      status: "starting",
      ...(seating ? {
        baseSeatingStatus: seating.status as "draft" | "review" | "published",
        ...(seating.revisionId ? { baseSeatingRevisionId: seating.revisionId } : {}),
        ...(seating.revisionVersion ? { baseSeatingRevisionVersion: seating.revisionVersion } : {}),
      } : { baseSeatingStatus: "empty" }),
      requestHash,
      snapshotBucket: dependencies.bucketName,
      snapshotKey,
      snapshotSha256: sha256,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    const created = await dependencies.store.putRun(run);
    if (!created) {
      const winner = await dependencies.store.getRun(eventId, request.optimizationRunId);
      if (winner?.requestHash === requestHash) {
        return context.json(
          buildRunResponse(winner, runStatusUrl(eventId, request.optimizationRunId)),
          202,
          { Location: runStatusUrl(eventId, request.optimizationRunId) },
        );
      }
      return errorResponse(context, 409, "DUPLICATE_RUN_ID", "This optimization run ID is already in use.");
    }

    try {
      const uploaded = await dependencies.snapshots.putSnapshot(snapshotKey, serialized);
      const executionInput: Record<string, unknown> = {
        schemaVersion: "1.0",
        optimizationRunId: request.optimizationRunId,
        eventId,
        snapshot: {
          bucket: dependencies.bucketName,
          key: snapshotKey,
          sha256,
          ...(uploaded.versionId ? { versionId: uploaded.versionId } : {}),
        },
      };
      const execution = await dependencies.workflow.start(executionInput, request.optimizationRunId);
      const accepted: OptimizationRunRecord = {
        ...run,
        status: "accepted",
        executionArn: execution.executionArn,
        ...(uploaded.versionId ? { snapshotVersionId: uploaded.versionId } : {}),
        updatedAt: now().toISOString(),
      };
      await dependencies.store.saveRun(accepted);

      const statusUrl = runStatusUrl(eventId, request.optimizationRunId);
      return context.json(
        {
          optimizationRunId: request.optimizationRunId,
          eventId,
          status: "accepted",
          statusUrl,
        },
        202,
        { Location: statusUrl },
      );
    } catch (error) {
      console.error(JSON.stringify({
        level: "error",
        event: "optimization_start_failed",
        requestId: context.get("requestId"),
        eventId,
        optimizationRunId: request.optimizationRunId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      }));
      await failRun(
        dependencies,
        run,
        "OPTIMIZATION_START_FAILED",
        "The optimization could not be started. Please retry.",
      );
      return errorResponse(context, 503, "OPTIMIZATION_START_FAILED", "The optimization could not be started. Please retry.");
    }
  });

  api.get("/events/:eventId/optimizations/:runId", async (context) => {
    const eventId = context.req.param("eventId");
    const runId = context.req.param("runId");
    if (!isUuid(eventId) || !isUuid(runId)) {
      return errorResponse(context, 400, "VALIDATION_ERROR", "The event and run IDs must be UUIDs.");
    }

    const authorization = await authorizeEvent(context, eventId, dependencies);
    if (isResponse(authorization)) return authorization;

    let run = await dependencies.store.getRun(eventId, runId);
    if (!run) {
      return errorResponse(context, 404, "NOT_FOUND", "The requested optimization run was not found.");
    }

    const statusUrl = runStatusUrl(eventId, runId);
    const existingProposal = await dependencies.store.getProposal(eventId, runId);
    if (existingProposal) {
      return context.json({
        optimizationRunId: runId,
        eventId,
        status: "completed",
        result: existingProposal.result,
      });
    }

    if (run.status === "failed") {
      return context.json({
        optimizationRunId: runId,
        eventId,
        status: "failed",
        error: run.error ?? { code: "OPTIMIZATION_FAILED", message: "The optimization could not be completed." },
      });
    }

    if (!run.executionArn) {
      return context.json({ optimizationRunId: runId, eventId, status: "accepted", statusUrl });
    }

    let execution: WorkflowExecution;
    try {
      execution = await dependencies.workflow.describe(run.executionArn);
    } catch (error) {
      console.error(JSON.stringify({
        level: "error",
        event: "optimization_status_lookup_failed",
        requestId: context.get("requestId"),
        eventId,
        optimizationRunId: runId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      }));
      return errorResponse(context, 503, "OPTIMIZATION_STATUS_UNAVAILABLE", "The optimization status is temporarily unavailable.");
    }

    if (execution.status === "RUNNING") {
      run = { ...run, status: "running", updatedAt: now().toISOString() };
      await dependencies.store.saveRun(run);
      return context.json({ optimizationRunId: runId, eventId, status: "running", statusUrl });
    }

    if (execution.status !== "SUCCEEDED" || typeof execution.output !== "string") {
      const failed = await failRun(
        dependencies,
        run,
        "OPTIMIZATION_FAILED",
        "The optimizer could not complete this run. Please review the constraints and try again.",
      );
      return context.json({
        optimizationRunId: runId,
        eventId,
        status: "failed",
        error: failed.error,
      });
    }

    try {
      const result: unknown = JSON.parse(execution.output);
      const snapshot = await dependencies.snapshots.getSnapshot(run.snapshotKey, run.snapshotVersionId);
      const snapshotSha = createHash("sha256").update(snapshot).digest("hex");
      if (snapshotSha !== run.snapshotSha256) {
        throw new Error("Snapshot integrity check failed.");
      }
      const request: unknown = JSON.parse(snapshot);
      if (
        !isOptimizationRequest(request, eventId) ||
        !isOptimizationResult(result, { eventId, optimizationRunId: runId }) ||
        !hasValidAssignments(request, result) ||
        !hasPreservedLockedAssignments(request, result)
      ) {
        throw new Error("The optimizer result failed contract or assignment validation.");
      }

      const completedAt = now().toISOString();
      const proposal: OptimizationProposalRecord = {
        PK: `EVENT#${eventId}`,
        SK: `PROPOSAL#${runId}`,
        entityType: "OPTIMIZATION_PROPOSAL",
        eventId,
        optimizationRunId: runId,
        result,
        createdAt: completedAt,
        basedOnSeatingStatus: run.baseSeatingStatus ?? "empty",
        ...(run.baseSeatingRevisionId ? { basedOnSeatingRevisionId: run.baseSeatingRevisionId } : {}),
        ...(run.baseSeatingRevisionVersion ? { basedOnSeatingRevisionVersion: run.baseSeatingRevisionVersion } : {}),
      };
      await dependencies.store.saveProposal(proposal);
      run = {
        ...run,
        status: "completed",
        proposalKey: proposal.SK,
        updatedAt: completedAt,
      };
      await dependencies.store.saveRun(run);

      return context.json({
        optimizationRunId: runId,
        eventId,
        status: "completed",
        result,
      });
    } catch (error) {
      console.error(JSON.stringify({
        level: "error",
        event: "optimization_result_rejected",
        requestId: context.get("requestId"),
        eventId,
        optimizationRunId: runId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      }));
      const failed = await failRun(
        dependencies,
        run,
        "INVALID_OPTIMIZER_RESULT",
        "The optimization result could not be validated. Please retry the optimization.",
      );
      return context.json({
        optimizationRunId: runId,
        eventId,
        status: "failed",
        error: failed.error,
      });
    }
  });
}
