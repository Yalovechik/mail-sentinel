import { SNSEvent, Context } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";
import { Tracer } from "@aws-lambda-powertools/tracer";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { v4 as uuidv4 } from "uuid";

// Initialize Powertools
const logger = new Logger({ serviceName: "raw-email-processor" });
const tracer = new Tracer({ serviceName: "raw-email-processor" });
const metrics = new Metrics({
  namespace: "MailSentinel",
  serviceName: "raw-email-processor",
});

// Initialize AWS SDK clients
const s3Client = tracer.captureAWSv3Client(new S3Client({}));

// Environment variables
const RAW_EMAIL_BUCKET_NAME = process.env.RAW_EMAIL_BUCKET_NAME!;

interface S3EventRecord {
  s3: {
    bucket: {
      name: string;
    };
    object: {
      key: string;
    };
  };
}

export const handler = async (
  event: SNSEvent,
  context: Context,
): Promise<void> => {
  // Set correlation ID in logger persistent keys
  logger.appendKeys({ correlationId: context.awsRequestId });

  logger.info("Processing SNS event for raw email storage", {
    recordCount: event.Records.length,
  });

  // Add custom metric
  metrics.addMetric(
    "RawEmailProcessingRequests",
    MetricUnit.Count,
    event.Records.length,
  );

  for (const record of event.Records) {
    await processRawEmailRecord(record);
  }

  // Publish metrics
  metrics.publishStoredMetrics();
};

const processRawEmailRecord = async (record: any): Promise<void> => {
  try {
    logger.info("Processing SNS record for raw email", {
      messageId: record.Sns.MessageId,
    });

    // Parse S3 event from SNS message
    const s3Event = JSON.parse(record.Sns.Message);

    if (!s3Event.Records || s3Event.Records.length === 0) {
      logger.warn("No S3 records found in SNS message", {
        messageId: record.Sns.MessageId,
      });
      return;
    }

    for (const s3Record of s3Event.Records) {
      await processS3RecordForRawEmail(s3Record);
    }

    metrics.addMetric("RawEmailsProcessedSuccessfully", MetricUnit.Count, 1);
  } catch (error) {
    logger.error("Error processing raw email record", {
      error: error instanceof Error ? error.message : "Unknown error",
      messageId: record.Sns.MessageId,
    });

    metrics.addMetric("RawEmailProcessingErrors", MetricUnit.Count, 1);
    throw error; // Re-throw to trigger DLQ
  }
};

const processS3RecordForRawEmail = async (
  s3Record: S3EventRecord,
): Promise<void> => {
  const sourceBucketName = s3Record.s3.bucket.name;
  const sourceObjectKey = decodeURIComponent(
    s3Record.s3.object.key.replace(/\+/g, " "),
  );

  logger.info("Processing raw email from S3", {
    sourceBucket: sourceBucketName,
    sourceKey: sourceObjectKey,
  });

  try {
    // Get email content from source S3 bucket
    const getObjectCommand = new GetObjectCommand({
      Bucket: sourceBucketName,
      Key: sourceObjectKey,
    });

    const response = await s3Client.send(getObjectCommand);

    if (!response.Body) {
      logger.warn("Empty email body", {
        bucket: sourceBucketName,
        key: sourceObjectKey,
      });
      return;
    }

    // Convert stream to buffer
    const emailContent = await response.Body.transformToByteArray();
    const emailBuffer = Buffer.from(emailContent);

    // Generate messageId for organized storage
    const messageId = uuidv4();

    // Create organized path: emails/raw/yyyy/mm/dd/{messageId}.eml
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");

    const rawEmailKey = `emails/raw/${year}/${month}/${day}/${messageId}.eml`;

    // Store raw email in organized structure
    const putObjectCommand = new PutObjectCommand({
      Bucket: RAW_EMAIL_BUCKET_NAME,
      Key: rawEmailKey,
      Body: emailBuffer,
      ContentType: "message/rfc822",
      Metadata: {
        originalBucket: sourceBucketName,
        originalKey: sourceObjectKey,
        processedAt: now.toISOString(),
        messageId: messageId,
      },
    });

    await s3Client.send(putObjectCommand);

    logger.info("Raw email stored successfully", {
      messageId: messageId,
      sourceBucket: sourceBucketName,
      sourceKey: sourceObjectKey,
      rawEmailBucket: RAW_EMAIL_BUCKET_NAME,
      rawEmailKey: rawEmailKey,
      size: emailBuffer.length,
    });

    // Add metrics
    metrics.addMetric("RawEmailsStored", MetricUnit.Count, 1);
    metrics.addMetric(
      "RawEmailSizeBytes",
      MetricUnit.Bytes,
      emailBuffer.length,
    );
  } catch (error) {
    logger.error("Error processing raw email S3 object", {
      error: error instanceof Error ? error.message : "Unknown error",
      sourceBucket: sourceBucketName,
      sourceKey: sourceObjectKey,
    });
    throw error;
  }
};
