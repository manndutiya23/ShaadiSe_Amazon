import {
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  PutCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  DescribeExecutionCommand,
  SFNClient,
  StartExecutionCommand,
} from "@aws-sdk/client-sfn";
import type {
  AwsOptimizationDependencies,
  EventRecord,
  OptimizationProposalRecord,
  OptimizationRunRecord,
  PersistedSeatingContext,
  WorkflowExecution,
} from "../routes/aws-optimizations.js";

function isConditionalCheckFailure(error: unknown): boolean {
  return error instanceof Error && error.name === "ConditionalCheckFailedException";
}

function isConditionalTransactionFailure(error: unknown): boolean {
  if (isConditionalCheckFailure(error)) return true;
  if (!(error instanceof Error) || error.name !== "TransactionCanceledException") return false;
  const reasons = (error as Error & { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons;
  return reasons?.some((reason) => reason.Code === "ConditionalCheckFailed") ?? false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createAwsOptimizationDependencies(): AwsOptimizationDependencies {
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "ap-south-1";
  const tableName = process.env.SHAADISE_TABLE_NAME ?? "";
  const bucketName = process.env.SHAADISE_BUCKET_NAME ?? "";
  const stateMachineArn = process.env.SHAADISE_OPTIMIZATION_STATE_MACHINE_ARN ?? "";

  const documentClient = DynamoDBDocumentClient.from(
    new DynamoDBClient({ region }),
    { marshallOptions: { removeUndefinedValues: true } },
  );
  const s3 = new S3Client({ region });
  const stepFunctions = new SFNClient({ region });

  const getItem = async <T>(PK: string, SK: string): Promise<T | null> => {
    if (!tableName) throw new Error("SHAADISE_TABLE_NAME is not configured.");
    const response = await documentClient.send(new GetCommand({
      TableName: tableName,
      Key: { PK, SK },
      ConsistentRead: true,
    }));
    return (response.Item as T | undefined) ?? null;
  };

  const putItem = async (item: Record<string, unknown>, onlyIfAbsent = false): Promise<boolean> => {
    if (!tableName) throw new Error("SHAADISE_TABLE_NAME is not configured.");
    try {
      await documentClient.send(new PutCommand({
        TableName: tableName,
        Item: item as never,
        ...(onlyIfAbsent ? {
          ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
        } : {}),
      }));
      return true;
    } catch (error) {
      if (onlyIfAbsent && isConditionalCheckFailure(error)) return false;
      throw error;
    }
  };

  return {
    tableName,
    bucketName,
    stateMachineArn,
    store: {
      getEvent: (eventId) => getItem<EventRecord>(`EVENT#${eventId}`, "META"),
      putEvent: async (event) => {
        if (!tableName) throw new Error("SHAADISE_TABLE_NAME is not configured.");
        const ownerIndex = {
          PK: `USER#${event.ownerCognitoSub}`,
          SK: `EVENT#${event.id}`,
          entityType: "USER_EVENT",
          cognitoSub: event.ownerCognitoSub,
          eventId: event.id,
          role: "owner",
          status: "active",
          membershipPK: event.PK,
          membershipSK: event.SK,
          updatedAt: event.updatedAt,
        };
        const existing = await getItem<EventRecord>(`EVENT#${event.id}`, "META");
        if (existing) {
          if (existing.ownerCognitoSub !== event.ownerCognitoSub) return false;
          // Backfill discovery for events created before this index was introduced.
          try {
            await documentClient.send(new PutCommand({
              TableName: tableName,
              Item: ownerIndex,
              ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
            }));
          } catch (error) {
            if (!isConditionalCheckFailure(error)) throw error;
          }
          return true;
        }
        try {
          await documentClient.send(new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: tableName,
                  Item: event as never,
                  ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
                },
              },
              {
                Put: {
                  TableName: tableName,
                  Item: ownerIndex,
                  ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
                },
              },
            ],
          }));
          return true;
        } catch (error) {
          if (isConditionalTransactionFailure(error)) return false;
          throw error;
        }
      },
      getMembership: async (eventId, cognitoSub) => {
        const member = await getItem<{ role?: string; status?: string }>(
          `EVENT#${eventId}`,
          `MEMBER#${cognitoSub}`,
        );
        return member ? { role: member.role, status: member.status } : null;
      },
      getRun: (eventId, runId) =>
        getItem<OptimizationRunRecord>(`EVENT#${eventId}`, `OPTIMIZATION#${runId}`),
      putRun: (run) => putItem(run as unknown as Record<string, unknown>, true),
      saveRun: async (run) => {
        await putItem(run as unknown as Record<string, unknown>);
      },
      getProposal: (eventId, runId) =>
        getItem<OptimizationProposalRecord>(`EVENT#${eventId}`, `PROPOSAL#${runId}`),
      getSeatingContext: async (eventId): Promise<PersistedSeatingContext | null> => {
        const PK = `EVENT#${eventId}`;
        const stateItem = await getItem<{ data?: Record<string, unknown> }>(PK, "SEATING#STATE");
        const state = stateItem?.data;
        if (!state || !isRecord(state)) return null;
        const draftId = typeof state.activeDraftRevisionId === "string" ? state.activeDraftRevisionId : null;
        const draftKey = typeof state.activeDraftRevisionKey === "string" ? state.activeDraftRevisionKey : null;
        const publishedId = typeof state.currentPublishedRevisionId === "string" ? state.currentPublishedRevisionId : null;
        const publishedKey = typeof state.currentPublishedRevisionKey === "string" ? state.currentPublishedRevisionKey : null;
        const isDraft = Boolean(draftId);
        const revisionId = draftId ?? publishedId;
        const revisionKey = draftId ? draftKey : publishedKey;
        if (!revisionId && !revisionKey) return null;
        if (!revisionId || !revisionKey) {
          return { status: "invalid", venueGeometryVersion: 0, assignments: [], locks: { familyGroupIds: [], tableIds: [] }, lockedGuestIds: [] };
        }
        const revisionItem = await getItem<{ data?: Record<string, unknown> }>(PK, revisionKey);
        const revision = revisionItem?.data;
        if (!revision || !isRecord(revision) || revision.id !== revisionId) {
          return { status: "invalid", venueGeometryVersion: 0, assignments: [], locks: { familyGroupIds: [], tableIds: [] }, lockedGuestIds: [] };
        }
        const allowedStatus = isDraft
          ? ["draft", "review", "publishing"].includes(String(revision.status))
          : revision.status === "published";
        if (!allowedStatus || typeof revision.venueGeometryVersion !== "number" ||
          !Number.isInteger(revision.version) || Number(revision.version) < 1 || !isRecord(revision.locks) ||
          !Array.isArray(revision.locks.familyGroupIds) || !Array.isArray(revision.locks.tableIds)) {
          return { status: "invalid", venueGeometryVersion: 0, assignments: [], locks: { familyGroupIds: [], tableIds: [] }, lockedGuestIds: [] };
        }
        const familyGroupIds = revision.locks.familyGroupIds.filter((id): id is string => typeof id === "string");
        const tableIds = revision.locks.tableIds.filter((id): id is string => typeof id === "string");
        const prefix = isDraft
          ? `ASSIGNMENT#DRAFT#${revisionId}#`
          : `ASSIGNMENT#${revisionId}#`;
        const storedAssignments: Record<string, unknown>[] = [];
        let cursor: { PK: string; SK: string } | undefined;
        do {
          const page = await documentClient.send(new QueryCommand({
            TableName: tableName,
            KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
            ExpressionAttributeValues: { ":pk": PK, ":prefix": prefix },
            ConsistentRead: true,
            Limit: 100,
            ...(cursor ? { ExclusiveStartKey: cursor } : {}),
          }));
          for (const item of page.Items ?? []) {
            if (isRecord(item) && isRecord(item.data)) storedAssignments.push(item.data);
          }
          const last = page.LastEvaluatedKey;
          cursor = last && typeof last.PK === "string" && typeof last.SK === "string"
            ? { PK: last.PK, SK: last.SK }
            : undefined;
        } while (cursor);

        if (!Number.isInteger(revision.assignmentCount) || storedAssignments.length !== revision.assignmentCount) {
          return { status: "invalid", venueGeometryVersion: 0, assignments: [], locks: { familyGroupIds: [], tableIds: [] }, lockedGuestIds: [] };
        }

        const lockedGuestIds = new Set<string>();
        const assignmentGuestIds = new Set(
          storedAssignments.filter((item) => typeof item.guestId === "string").map((item) => String(item.guestId)),
        );
        if (familyGroupIds.length > 0 && assignmentGuestIds.size > 0) {
          const familySet = new Set(familyGroupIds);
          let guestCursor: { PK: string; SK: string } | undefined;
          do {
            const page = await documentClient.send(new QueryCommand({
              TableName: tableName,
              KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
              ExpressionAttributeValues: { ":pk": PK, ":prefix": "GUEST#" },
              ConsistentRead: true,
              Limit: 100,
              ...(guestCursor ? { ExclusiveStartKey: guestCursor } : {}),
            }));
            for (const item of page.Items ?? []) {
              if (!isRecord(item) || !isRecord(item.data)) continue;
              if (typeof item.data.id === "string" && assignmentGuestIds.has(item.data.id) &&
                typeof item.data.familyGroupId === "string" && familySet.has(item.data.familyGroupId)) {
                lockedGuestIds.add(item.data.id);
              }
            }
            const last = page.LastEvaluatedKey;
            guestCursor = last && typeof last.PK === "string" && typeof last.SK === "string"
              ? { PK: last.PK, SK: last.SK }
              : undefined;
          } while (guestCursor);
        }
        return {
          status: revision.status as PersistedSeatingContext["status"],
          revisionId: revision.id as string,
          revisionVersion: revision.version as number,
          venueGeometryVersion: revision.venueGeometryVersion,
          assignments: storedAssignments,
          locks: { familyGroupIds, tableIds },
          lockedGuestIds: [...lockedGuestIds],
        };
      },
      saveProposal: async (proposal) => {
        await putItem(proposal as unknown as Record<string, unknown>);
      },
    },
    snapshots: {
      putSnapshot: async (key, body) => {
        if (!bucketName) throw new Error("SHAADISE_BUCKET_NAME is not configured.");
        const response = await s3.send(new PutObjectCommand({
          Bucket: bucketName,
          Key: key,
          Body: body,
          ContentType: "application/json",
        }));
        return response.VersionId ? { versionId: response.VersionId } : {};
      },
      getSnapshot: async (key, versionId) => {
        if (!bucketName) throw new Error("SHAADISE_BUCKET_NAME is not configured.");
        const response = await s3.send(new GetObjectCommand({
          Bucket: bucketName,
          Key: key,
          ...(versionId ? { VersionId: versionId } : {}),
        }));
        if (!response.Body) throw new Error("The optimization snapshot was empty.");
        return response.Body.transformToString("utf-8");
      },
    },
    workflow: {
      start: async (input, executionName) => {
        if (!stateMachineArn) throw new Error("SHAADISE_OPTIMIZATION_STATE_MACHINE_ARN is not configured.");
        const response = await stepFunctions.send(new StartExecutionCommand({
          stateMachineArn,
          name: executionName,
          input: JSON.stringify(input),
        }));
        if (!response.executionArn) throw new Error("Step Functions did not return an execution ARN.");
        return { executionArn: response.executionArn };
      },
      describe: async (executionArn): Promise<WorkflowExecution> => {
        const response = await stepFunctions.send(new DescribeExecutionCommand({ executionArn }));
        const status = response.status;
        if (!status) throw new Error("Step Functions returned no execution status.");
        if (status === "RUNNING") {
          return { status: "RUNNING" };
        }
        if (
          status === "SUCCEEDED" ||
          status === "FAILED" ||
          status === "TIMED_OUT" ||
          status === "ABORTED"
        ) {
          return {
            status,
            ...(response.output ? { output: response.output } : {}),
          };
        }
        return { status: "FAILED" };
      },
    },
    now: () => new Date(),
  };
}
