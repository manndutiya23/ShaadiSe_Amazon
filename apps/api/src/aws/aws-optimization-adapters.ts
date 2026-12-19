import {
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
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
  WorkflowExecution,
} from "../routes/aws-optimizations.js";

function isConditionalCheckFailure(error: unknown): boolean {
  return error instanceof Error && error.name === "ConditionalCheckFailedException";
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
      putEvent: (event) => putItem(event as unknown as Record<string, unknown>, true),
      getMembership: async (eventId, cognitoSub) => {
        const member = await getItem<{ role?: string }>(
          `EVENT#${eventId}`,
          `MEMBER#${cognitoSub}`,
        );
        return member ? { role: member.role } : null;
      },
      getRun: (eventId, runId) =>
        getItem<OptimizationRunRecord>(`EVENT#${eventId}`, `OPTIMIZATION#${runId}`),
      putRun: (run) => putItem(run as unknown as Record<string, unknown>, true),
      saveRun: async (run) => {
        await putItem(run as unknown as Record<string, unknown>);
      },
      getProposal: (eventId, runId) =>
        getItem<OptimizationProposalRecord>(`EVENT#${eventId}`, `PROPOSAL#${runId}`),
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
        if (status === "PENDING" || status === "RUNNING") {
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
