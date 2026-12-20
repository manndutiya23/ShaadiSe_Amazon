import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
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
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type AwsImportRecord = {
  id: string;
  eventId: string;
  status: "pending_upload" | "processing" | "completed" | "completed_with_issues" | "failed";
  fileName: string;
  contentType: "text/csv";
  declaredSizeBytes: number;
  uploadKey: string;
  resultKey: string;
  uploadExpiresAt: string;
  columnMapping?: Array<string | null>;
  headers?: string[];
  skipDuplicates: boolean;
  requestHash: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
};

export type AwsImportDependencies = {
  tableName: string;
  bucketName: string;
  uploadUrlTtlSeconds: number;
  getItem<T extends Record<string, unknown>>(PK: string, SK: string): Promise<T | null>;
  putItem(item: Record<string, unknown>): Promise<boolean>;
  createUploadUrl(key: string, contentLength: number): Promise<string>;
  getResult(key: string): Promise<string>;
  now?: () => Date;
  newId?: () => string;
};

function isConditionalCheckFailure(error: unknown): boolean {
  return error instanceof Error && error.name === "ConditionalCheckFailedException";
}

export function createAwsImportDependencies(): AwsImportDependencies {
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "ap-south-1";
  const tableName = process.env.SHAADISE_TABLE_NAME ?? "";
  const bucketName = process.env.SHAADISE_BUCKET_NAME ?? "";
  const configuredTtl = Number(process.env.SHAADISE_IMPORT_UPLOAD_URL_TTL_SECONDS ?? "600");
  const uploadUrlTtlSeconds = Number.isInteger(configuredTtl) && configuredTtl >= 60 && configuredTtl <= 900
    ? configuredTtl
    : 600;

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

    getItem: async <T extends Record<string, unknown>>(PK: string, SK: string): Promise<T | null> => {
      const response = await documentClient.send(new GetCommand({
        TableName: requireTable(),
        Key: { PK, SK },
        ConsistentRead: true,
      }));
      return (response.Item as T | undefined) ?? null;
    },

    putItem: async (item: Record<string, unknown>): Promise<boolean> => {
      try {
        await documentClient.send(new PutCommand({
          TableName: requireTable(),
          Item: item,
          ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
        }));
        return true;
      } catch (error) {
        if (isConditionalCheckFailure(error)) return false;
        throw error;
      }
    },

    createUploadUrl: async (key: string, contentLength: number): Promise<string> => {
      const command = new PutObjectCommand({
        Bucket: requireBucket(),
        Key: key,
        ContentType: "text/csv",
        ContentLength: contentLength,
        Tagging: "shaadise-kind=guest-import-upload",
      });
      return getSignedUrl(s3, command, {
        expiresIn: uploadUrlTtlSeconds,
        signableHeaders: new Set(["content-type", "content-length"]),
        unhoistableHeaders: new Set(["x-amz-tagging"]),
      });
    },

    getResult: async (key: string): Promise<string> => {
      const response = await s3.send(new GetObjectCommand({
        Bucket: requireBucket(),
        Key: key,
      }));
      if (!response.Body) throw new Error("The import result object was empty.");
      return response.Body.transformToString("utf-8");
    },
  };
}
