import {
  AdminCreateUserCommand,
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";

export type AwsMemberIdentity = { sub: string; email: string; created: boolean };

export type AwsMemberDependencies = {
  getItem<T>(PK: string, SK: string): Promise<T | null>;
  queryEventMembers(eventId: string): Promise<Array<Record<string, unknown>>>;
  queryUserMembershipKeys(cognitoSub: string): Promise<Array<{ PK: string; SK: string }>>;
  putMembership(item: Record<string, unknown>, expectedUpdatedAt?: string): Promise<boolean>;
  createOrGetCognitoUser(email: string): Promise<AwsMemberIdentity>;
};

function isConditionalFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "ConditionalCheckFailedException") return true;
  if (error.name !== "TransactionCanceledException") return false;
  const reasons = (error as Error & { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons;
  return reasons?.some((reason) => reason.Code === "ConditionalCheckFailed") ?? false;
}

function attribute(
  attributes: Array<{ Name?: string; Value?: string }> | undefined,
  name: string,
): string | undefined {
  return attributes?.find((item) => item.Name === name)?.Value;
}

function identity(
  attributes: Array<{ Name?: string; Value?: string }> | undefined,
  created: boolean,
  enabled: boolean,
): AwsMemberIdentity {
  const sub = attribute(attributes, "sub");
  const email = attribute(attributes, "email");
  if (!sub || !email) throw new Error("COGNITO_USER_ATTRIBUTES_INCOMPLETE");
  if (!enabled) throw new Error("COGNITO_USER_DISABLED");
  return { sub, email: email.toLowerCase(), created };
}

function userMembershipItem(item: Record<string, unknown>): Record<string, unknown> {
  const cognitoSub = item.cognitoSub;
  const eventId = item.eventId;
  const membershipPK = item.PK;
  const membershipSK = item.SK;
  if (
    typeof cognitoSub !== "string" ||
    typeof eventId !== "string" ||
    typeof membershipPK !== "string" ||
    typeof membershipSK !== "string"
  ) {
    throw new Error("MEMBERSHIP_INDEX_KEYS_MISSING");
  }

  return {
    PK: "USER#" + cognitoSub,
    SK: "EVENT#" + eventId,
    entityType: "USER_MEMBERSHIP",
    cognitoSub,
    eventId,
    membershipPK,
    membershipSK,
    role: item.role,
    status: item.status,
    updatedAt: item.updatedAt,
  };
}

export function createAwsMemberDependencies(): AwsMemberDependencies {
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "ap-south-1";
  const tableName = process.env.SHAADISE_TABLE_NAME ?? "";
  const userPoolId = process.env.COGNITO_USER_POOL_ID ?? "";
  const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
    marshallOptions: { removeUndefinedValues: true },
  });
  const cognito = new CognitoIdentityProviderClient({ region });

  const getItem = async <T>(PK: string, SK: string): Promise<T | null> => {
    if (!tableName) throw new Error("SHAADISE_TABLE_NAME is not configured.");
    const result = await documentClient.send(new GetCommand({
      TableName: tableName,
      Key: { PK, SK },
      ConsistentRead: true,
    }));
    return (result.Item as T | undefined) ?? null;
  };

  const queryPrefix = async (PK: string, prefix: string): Promise<Array<Record<string, unknown>>> => {
    if (!tableName) throw new Error("SHAADISE_TABLE_NAME is not configured.");
    const items: Array<Record<string, unknown>> = [];
    let cursor: Record<string, unknown> | undefined;
    do {
      const result = await documentClient.send(new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: { ":pk": PK, ":prefix": prefix },
        ConsistentRead: true,
        Limit: 100,
        ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }));
      items.push(...(result.Items ?? []) as Array<Record<string, unknown>>);
      cursor = result.LastEvaluatedKey as Record<string, unknown> | undefined;
    } while (cursor);
    return items;
  };

  return {
    getItem,
    queryEventMembers: (eventId) => queryPrefix("EVENT#" + eventId, "MEMBER#"),
    queryUserMembershipKeys: async (cognitoSub) => {
      // This is a base-table query, not a GSI query. USER# partitions contain
      // owner-event references and coordinator-membership references; ConsistentRead
      // makes a new invitation/event discoverable immediately.
      const items = await queryPrefix("USER#" + cognitoSub, "EVENT#");
      return items
        .filter((item) => typeof item.membershipPK === "string" && typeof item.membershipSK === "string")
        .map((item) => ({
          PK: item.membershipPK as string,
          SK: item.membershipSK as string,
        }));
    },
    putMembership: async (item, expectedUpdatedAt) => {
      if (!tableName) throw new Error("SHAADISE_TABLE_NAME is not configured.");
      const indexItem = userMembershipItem(item);
      const condition = expectedUpdatedAt === undefined
        ? { ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)" }
        : {
            ConditionExpression: "attribute_exists(PK) AND #updatedAt = :expected",
            ExpressionAttributeNames: { "#updatedAt": "updatedAt" },
            ExpressionAttributeValues: { ":expected": expectedUpdatedAt },
          };
      try {
        await documentClient.send(new TransactWriteCommand({
          TransactItems: [
            { Put: { TableName: tableName, Item: item as never, ...condition } },
            { Put: { TableName: tableName, Item: indexItem as never, ...condition } },
          ],
        }));
        return true;
      } catch (error) {
        if (isConditionalFailure(error)) return false;
        throw error;
      }
    },
    createOrGetCognitoUser: async (email) => {
      if (!userPoolId) throw new Error("COGNITO_USER_POOL_ID is not configured.");
      try {
        const created = await cognito.send(new AdminCreateUserCommand({
          UserPoolId: userPoolId,
          Username: email,
          DesiredDeliveryMediums: ["EMAIL"],
          UserAttributes: [{ Name: "email", Value: email }],
        }));
        return identity(created.User?.Attributes, true, created.User?.Enabled !== false);
      } catch (error) {
        if (!(error instanceof Error) || error.name !== "UsernameExistsException") throw error;
      }
      const existing = await cognito.send(new AdminGetUserCommand({
        UserPoolId: userPoolId,
        Username: email,
      }));
      return identity(existing.UserAttributes, false, existing.Enabled !== false);
    },
  };
}
