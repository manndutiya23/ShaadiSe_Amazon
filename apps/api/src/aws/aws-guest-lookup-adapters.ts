import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  PutCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";

export type AwsGuestLookupKey = { PK: string; SK: string };
export type AwsGuestLookupPointerCondition =
  | { kind: "absent" }
  | { kind: "version"; expected: number };

export type AwsGuestLookupDependencies = {
  tableName: string;
  getItem<T extends Record<string, unknown>>(PK: string, SK: string): Promise<T | null>;
  queryItems<T extends Record<string, unknown>>(
    PK: string,
    sortKeyPrefix: string,
    limit: number,
    exclusiveStartKey?: AwsGuestLookupKey,
  ): Promise<{ items: T[]; lastEvaluatedKey?: AwsGuestLookupKey }>;
  createInvitation(
    lookupItem: Record<string, unknown>,
    pointerItem: Record<string, unknown>,
    pointerCondition: AwsGuestLookupPointerCondition,
  ): Promise<boolean>;
  putVersionedItem(
    item: Record<string, unknown>,
    condition: AwsGuestLookupPointerCondition,
  ): Promise<boolean>;
  now?: () => Date;
  newId?: () => string;
};

function isConditionalConflict(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "TransactionCanceledException" ||
    error.name === "ConditionalCheckFailedException";
}

function conditionForVersion(condition: AwsGuestLookupPointerCondition) {
  if (condition.kind === "absent") {
    return {
      ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
    };
  }
  return {
    ConditionExpression: "attribute_exists(PK) AND #data.#version = :expected",
    ExpressionAttributeNames: { "#data": "data", "#version": "version" },
    ExpressionAttributeValues: { ":expected": condition.expected },
  };
}

export function createAwsGuestLookupDependencies(): AwsGuestLookupDependencies {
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
      exclusiveStartKey?: AwsGuestLookupKey,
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
    createInvitation: async (lookupItem, pointerItem, pointerCondition) => {
      try {
        await client.send(new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: requireTable(),
                Item: lookupItem,
                ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
              },
            },
            {
              Put: {
                TableName: requireTable(),
                Item: pointerItem,
                ...conditionForVersion(pointerCondition),
              },
            },
          ],
        }));
        return true;
      } catch (caught) {
        if (isConditionalConflict(caught)) return false;
        throw caught;
      }
    },
    putVersionedItem: async (item, condition) => {
      try {
        await client.send(new PutCommand({
          TableName: requireTable(),
          Item: item,
          ...conditionForVersion(condition),
        }));
        return true;
      } catch (caught) {
        if (isConditionalConflict(caught)) return false;
        throw caught;
      }
    },
    now: () => new Date(),
  };
}
