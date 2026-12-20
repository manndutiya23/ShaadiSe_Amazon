import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";

export type AwsEventDataPutCondition =
  | { kind: "absent" }
  | { kind: "updatedAt"; expected: string }
  | { kind: "geometryVersion"; expected: number };

export type AwsEventDataKey = { PK: string; SK: string };

export type AwsEventDataDependencies = {
  tableName: string;
  getItem<T extends Record<string, unknown>>(PK: string, SK: string): Promise<T | null>;
  putItem(
    item: Record<string, unknown>,
    condition?: AwsEventDataPutCondition,
  ): Promise<boolean>;
  queryItems<T extends Record<string, unknown>>(
    PK: string,
    sortKeyPrefix: string,
    limit: number,
    exclusiveStartKey?: AwsEventDataKey,
  ): Promise<{
    items: T[];
    lastEvaluatedKey?: AwsEventDataKey;
  }>;
  deleteItem(PK: string, SK: string, expectedUpdatedAt: string): Promise<boolean>;
  now?: () => Date;
  newId?: () => string;
};

function isConditionalCheckFailure(error: unknown): boolean {
  return error instanceof Error && error.name === "ConditionalCheckFailedException";
}

export function createAwsEventDataDependencies(): AwsEventDataDependencies {
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "ap-south-1";
  const tableName = process.env.SHAADISE_TABLE_NAME ?? "";
  const documentClient = DynamoDBDocumentClient.from(
    new DynamoDBClient({ region }),
    { marshallOptions: { removeUndefinedValues: true } },
  );

  function requireTable(): string {
    if (!tableName) throw new Error("SHAADISE_TABLE_NAME is not configured.");
    return tableName;
  }

  return {
    tableName,

    getItem: async <T extends Record<string, unknown>>(PK: string, SK: string): Promise<T | null> => {
      const response = await documentClient.send(new GetCommand({
        TableName: requireTable(),
        Key: { PK, SK },
        ConsistentRead: true,
      }));
      return (response.Item as T | undefined) ?? null;
    },

    putItem: async (
      item: Record<string, unknown>,
      condition?: AwsEventDataPutCondition,
    ): Promise<boolean> => {
      const input: Record<string, unknown> = {
        TableName: requireTable(),
        Item: item,
      };

      if (condition?.kind === "absent") {
        input.ConditionExpression = "attribute_not_exists(PK) AND attribute_not_exists(SK)";
      } else if (condition?.kind === "updatedAt") {
        input.ConditionExpression = "attribute_exists(PK) AND #data.#updatedAt = :expected";
        input.ExpressionAttributeNames = { "#data": "data", "#updatedAt": "updatedAt" };
        input.ExpressionAttributeValues = { ":expected": condition.expected };
      } else if (condition?.kind === "geometryVersion") {
        input.ConditionExpression = "attribute_exists(PK) AND #data.#geometryVersion = :expected";
        input.ExpressionAttributeNames = { "#data": "data", "#geometryVersion": "geometryVersion" };
        input.ExpressionAttributeValues = { ":expected": condition.expected };
      }

      try {
        await documentClient.send(new PutCommand(input as never));
        return true;
      } catch (error) {
        if (condition && isConditionalCheckFailure(error)) return false;
        throw error;
      }
    },

    queryItems: async <T extends Record<string, unknown>>(
      PK: string,
      sortKeyPrefix: string,
      limit: number,
      exclusiveStartKey?: AwsEventDataKey,
    ) => {
      const response = await documentClient.send(new QueryCommand({
        TableName: requireTable(),
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: {
          ":pk": PK,
          ":prefix": sortKeyPrefix,
        },
        Limit: limit,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        ConsistentRead: true,
      }));

      const last = response.LastEvaluatedKey;
      return {
        items: (response.Items ?? []) as T[],
        ...(last && typeof last.PK === "string" && typeof last.SK === "string"
          ? { lastEvaluatedKey: { PK: last.PK, SK: last.SK } }
          : {}),
      };
    },

    deleteItem: async (
      PK: string,
      SK: string,
      expectedUpdatedAt: string,
    ): Promise<boolean> => {
      try {
        await documentClient.send(new DeleteCommand({
          TableName: requireTable(),
          Key: { PK, SK },
          ConditionExpression: "attribute_exists(PK) AND #data.#updatedAt = :expected",
          ExpressionAttributeNames: { "#data": "data", "#updatedAt": "updatedAt" },
          ExpressionAttributeValues: { ":expected": expectedUpdatedAt },
        }));
        return true;
      } catch (error) {
        if (isConditionalCheckFailure(error)) return false;
        throw error;
      }
    },
  };
}
