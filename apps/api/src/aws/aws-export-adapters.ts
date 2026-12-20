import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type AwsExportKey = { PK: string; SK: string };
export type AwsExportCondition =
  | { kind: "absent" }
  | { kind: "version"; expected: number };

export type AwsExportHead = {
  contentLength: number;
  contentType?: string;
  metadata: Record<string, string | undefined>;
  checksumSha256?: string;
  versionId?: string;
};

export type AwsExportDependencies = {
  tableName: string;
  bucketName: string;
  uploadUrlTtlSeconds: number;
  downloadUrlTtlSeconds: number;
  getItem<T extends Record<string, unknown>>(PK: string, SK: string): Promise<T | null>;
  queryItems<T extends Record<string, unknown>>(
    PK: string,
    sortKeyPrefix: string,
    limit: number,
    exclusiveStartKey?: AwsExportKey,
  ): Promise<{ items: T[]; lastEvaluatedKey?: AwsExportKey }>;
  putItem(item: Record<string, unknown>, condition: AwsExportCondition): Promise<boolean>;
  createUploadUrl(args: {
    key: string;
    contentType: string;
    contentLength: number;
    sha256: string;
    exportId: string;
    eventId: string;
  }): Promise<string>;
  headObject(key: string): Promise<AwsExportHead | null>;
  createDownloadUrl(key: string, contentType: string, fileName: string, versionId?: string): Promise<string>;
  now?: () => Date;
  newId?: () => string;
};

function isConditionalFailure(error: unknown): boolean {
  return error instanceof Error && error.name === "ConditionalCheckFailedException";
}

function isMissingObject(error: unknown): boolean {
  return error instanceof Error &&
    (error.name === "NotFound" || error.name === "NoSuchKey" ||
      (error as Error & { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404);
}

function conditionForWrite(condition: AwsExportCondition) {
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

export function createAwsExportDependencies(): AwsExportDependencies {
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "ap-south-1";
  const tableName = process.env.SHAADISE_TABLE_NAME ?? "";
  const bucketName = process.env.SHAADISE_BUCKET_NAME ?? "";
  const uploadTtl = Number(process.env.SHAADISE_EXPORT_UPLOAD_URL_TTL_SECONDS ?? "600");
  const downloadTtl = Number(process.env.SHAADISE_EXPORT_DOWNLOAD_URL_TTL_SECONDS ?? "300");
  const uploadUrlTtlSeconds = Number.isInteger(uploadTtl) && uploadTtl >= 60 && uploadTtl <= 900 ? uploadTtl : 600;
  const downloadUrlTtlSeconds = Number.isInteger(downloadTtl) && downloadTtl >= 60 && downloadTtl <= 900 ? downloadTtl : 300;
  const documentClient = DynamoDBDocumentClient.from(
    new DynamoDBClient({ region }),
    { marshallOptions: { removeUndefinedValues: true } },
  );
  const s3 = new S3Client({ region });

  function requireTable(): string {
    if (!tableName) throw new Error("SHAADISE_TABLE_NAME is not configured.");
    return tableName;
  }
  function requireBucket(): string {
    if (!bucketName) throw new Error("SHAADISE_BUCKET_NAME is not configured.");
    return bucketName;
  }

  return {
    tableName,
    bucketName,
    uploadUrlTtlSeconds,
    downloadUrlTtlSeconds,
    getItem: async <T extends Record<string, unknown>>(PK: string, SK: string): Promise<T | null> => {
      const response = await documentClient.send(new GetCommand({
        TableName: requireTable(), Key: { PK, SK }, ConsistentRead: true,
      }));
      return (response.Item as T | undefined) ?? null;
    },
    queryItems: async <T extends Record<string, unknown>>(
      PK: string, sortKeyPrefix: string, limit: number, exclusiveStartKey?: AwsExportKey,
    ) => {
      const response = await documentClient.send(new QueryCommand({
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
    putItem: async (item, condition) => {
      try {
        await documentClient.send(new PutCommand({
          TableName: requireTable(), Item: item, ...conditionForWrite(condition),
        }));
        return true;
      } catch (caught) {
        if (isConditionalFailure(caught)) return false;
        throw caught;
      }
    },
    createUploadUrl: async ({ key, contentType, contentLength, sha256, exportId, eventId }) => {
      const command = new PutObjectCommand({
        Bucket: requireBucket(),
        Key: key,
        ContentType: contentType,
        ContentLength: contentLength,
        ChecksumSHA256: Buffer.from(sha256, "hex").toString("base64"),
        Tagging: "shaadise-kind=generated-export",
        Metadata: {
          sha256,
          "export-id": exportId,
          "event-id": eventId,
        },
      });
      return getSignedUrl(s3, command, {
        expiresIn: uploadUrlTtlSeconds,
        signableHeaders: new Set([
          "content-type", "content-length", "x-amz-checksum-sha256", "x-amz-tagging",
          "x-amz-meta-sha256", "x-amz-meta-export-id", "x-amz-meta-event-id",
        ]),
        unhoistableHeaders: new Set([
          "x-amz-checksum-sha256", "x-amz-tagging", "x-amz-meta-sha256", "x-amz-meta-export-id", "x-amz-meta-event-id",
        ]),
      });
    },
    headObject: async (key) => {
      try {
        const result = await s3.send(new HeadObjectCommand({ Bucket: requireBucket(), Key: key, ChecksumMode: "ENABLED" }));
        if (typeof result.ContentLength !== "number") return null;
        return {
          contentLength: result.ContentLength,
          contentType: result.ContentType,
          metadata: result.Metadata ?? {},
          ...(result.ChecksumSHA256 ? { checksumSha256: result.ChecksumSHA256 } : {}),
          ...(result.VersionId ? { versionId: result.VersionId } : {}),
        };
      } catch (caught) {
        if (isMissingObject(caught)) return null;
        throw caught;
      }
    },
    createDownloadUrl: async (key, contentType, fileName, versionId) => getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: requireBucket(),
        Key: key,
        ...(versionId ? { VersionId: versionId } : {}),
        ResponseContentType: contentType,
        ResponseContentDisposition: `attachment; filename="${fileName}"`,
        ResponseCacheControl: "private, no-store",
      }),
      { expiresIn: downloadUrlTtlSeconds },
    ),
    now: () => new Date(),
  };
}
