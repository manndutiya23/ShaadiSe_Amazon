import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";

export type AwsSeatingKey = { PK: string; SK: string };
export type AwsSeatingCondition =
  | { kind: "absent" }
  | { kind: "version"; expected: number }
  | { kind: "geometryVersion"; expected: number };
export type AwsSeatingWrite =
  | { kind: "put"; item: Record<string, unknown>; condition?: AwsSeatingCondition }
  | { kind: "delete"; key: AwsSeatingKey }
  | { kind: "check"; key: AwsSeatingKey; condition: Extract<AwsSeatingCondition, { kind: "geometryVersion" }> };

export type AwsSeatingDependencies = {
  tableName: string;
  getItem<T extends Record<string, unknown>>(PK: string, SK: string): Promise<T | null>;
  queryItems<T extends Record<string, unknown>>(
    PK: string,
    sortKeyPrefix: string,
    limit: number,
    exclusiveStartKey?: AwsSeatingKey,
  ): Promise<{ items: T[]; lastEvaluatedKey?: AwsSeatingKey }>;
  transactWrite(actions: AwsSeatingWrite[]): Promise<boolean>;
  now?: () => Date;
  newId?: () => string;
};

function isTransactionConflict(error: unknown): boolean {
  return error instanceof Error && (
    error.name === "TransactionCanceledException" ||
    error.name === "ConditionalCheckFailedException"
  );
}

export function createAwsSeatingDependencies(): AwsSeatingDependencies {
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "ap-south-1";
  const tableName = process.env.SHAADISE_TABLE_NAME ?? "";
  const client = DynamoDBDocumentClient.from(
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
      const response = await client.send(new GetCommand({
        TableName: requireTable(),
        Key: { PK, SK },
        ConsistentRead: true,
      }));
      return (response.Item as T | undefined) ?? null;
    },
    queryItems: async <T extends Record<string, unknown>>(
      PK: string,
      sortKeyPrefix: string,
      limit: number,
      exclusiveStartKey?: AwsSeatingKey,
    ) => {
      const response = await client.send(new QueryCommand({
        TableName: requireTable(),
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: { ":pk": PK, ":prefix": sortKeyPrefix },
        Limit: limit,
        ConsistentRead: true,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      }));
      const last = response.LastEvaluatedKey;
      return {
        items: (response.Items ?? []) as T[],
        ...(last && typeof last.PK === "string" && typeof last.SK === "string"
          ? { lastEvaluatedKey: { PK: last.PK, SK: last.SK } }
          : {}),
      };
    },
    transactWrite: async (actions: AwsSeatingWrite[]): Promise<boolean> => {
      if (actions.length < 1 || actions.length > 100) {
        throw new Error("DynamoDB seating transactions must contain 1–100 actions.");
      }
      const transactItems = actions.map((action) => {
        if (action.kind === "delete") {
          return { Delete: { TableName: requireTable(), Key: action.key } };
        }
        if (action.kind === "check") {
          return {
            ConditionCheck: {
              TableName: requireTable(),
              Key: action.key,
              ConditionExpression: "attribute_exists(PK) AND #data.#geometryVersion = :expected",
              ExpressionAttributeNames: { "#data": "data", "#geometryVersion": "geometryVersion" },
              ExpressionAttributeValues: { ":expected": action.condition.expected },
            },
          };
        }
        const put: Record<string, unknown> = {
          TableName: requireTable(),
          Item: action.item,
        };
        if (action.condition?.kind === "absent") {
          put.ConditionExpression = "attribute_not_exists(PK) AND attribute_not_exists(SK)";
        } else if (action.condition?.kind === "version") {
          put.ConditionExpression = "attribute_exists(PK) AND #data.#version = :expected";
          put.ExpressionAttributeNames = { "#data": "data", "#version": "version" };
          put.ExpressionAttributeValues = { ":expected": action.condition.expected };
        }
        return { Put: put };
      });
      try {
        await client.send(new TransactWriteCommand({ TransactItems: transactItems as never }));
        return true;
      } catch (caught) {
        if (isTransactionConflict(caught)) return false;
        throw caught;
      }
    },
    now: () => new Date(),
  };
}
