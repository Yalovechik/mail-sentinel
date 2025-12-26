import { SQSEvent, SQSRecord, Context } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";
import { Tracer } from "@aws-lambda-powertools/tracer";
import { Metrics, MetricUnits } from "@aws-lambda-powertools/metrics";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";

// Initialize Powertools
const logger = new Logger({ serviceName: "mail-sentinel" });
const tracer = new Tracer({ serviceName: "mail-sentinel" });
const metrics = new Metrics({
  namespace: "MailSentinel",
  serviceName: "mail-sentinel",
});

// Initialize AWS SDK clients
const s3Client = tracer.captureAWSv3Client(new S3Client({}));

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
  event: SQSEvent,
  context: Context,
): Promise<void> => {
  // Add correlation ID for tracing
  tracer.putAnnotation("correlationId", context.awsRequestId);

  logger.info("Processing SQS event", {
    recordCount: event.Records.length,
    correlationId: context.awsRequestId,
  });

  // Add custom metric
  metrics.addMetric("EmailsReceived", MetricUnits.Count, event.Records.length);

  for (const record of event.Records) {
    await processEmailRecord(record);
  }

  // Publish metrics
  metrics.publishStoredMetrics();
};

const processEmailRecord = async (record: SQSRecord): Promise<void> => {
  try {
    logger.info("Processing SQS record", { messageId: record.messageId });

    // Parse S3 event from SQS message
    const s3Event = JSON.parse(record.body);

    if (!s3Event.Records || s3Event.Records.length === 0) {
      logger.warn("No S3 records found in SQS message", {
        messageId: record.messageId,
      });
      return;
    }

    for (const s3Record of s3Event.Records) {
      await processS3Record(s3Record);
    }

    metrics.addMetric("EmailsProcessedSuccessfully", MetricUnits.Count, 1);
  } catch (error) {
    logger.error("Error processing email record", {
      error: error instanceof Error ? error.message : "Unknown error",
      messageId: record.messageId,
    });

    metrics.addMetric("EmailProcessingErrors", MetricUnits.Count, 1);
    throw error; // Re-throw to trigger DLQ
  }
};

const processS3Record = async (s3Record: S3EventRecord): Promise<void> => {
  const bucketName = s3Record.s3.bucket.name;
  const objectKey = decodeURIComponent(
    s3Record.s3.object.key.replace(/\+/g, " "),
  );

  logger.info("Processing email from S3", {
    bucket: bucketName,
    key: objectKey,
  });

  try {
    // Get email content from S3
    const getObjectCommand = new GetObjectCommand({
      Bucket: bucketName,
      Key: objectKey,
    });

    const response = await s3Client.send(getObjectCommand);

    if (!response.Body) {
      logger.warn("Empty email body", { bucket: bucketName, key: objectKey });
      return;
    }

    // Convert stream to string
    const emailContent = await response.Body.transformToString();

    // Log email metadata (avoid logging full content for security)
    const emailLines = emailContent.split("\n");
    const headers = emailLines
      .slice(0, 20)
      .filter((line) => line.includes(":")); // First 20 lines with headers

    logger.info("Email processed successfully", {
      bucket: bucketName,
      key: objectKey,
      contentLength: emailContent.length,
      headerCount: headers.length,
      // Log some basic headers (be careful with sensitive data)
      sampleHeaders: headers
        .slice(0, 5)
        .map((h) => h.split(":")[0])
        .join(", "),
    });

    // TODO: Add your email processing logic here
    // For example:
    // - Parse email headers and body
    // - Extract attachments
    // - Run security analysis
    // - Store processed data in database
    // - Send notifications

    console.log("📧 Email received and processed!");
    console.log(`📁 Bucket: ${bucketName}`);
    console.log(`🔑 Key: ${objectKey}`);
    console.log(`📏 Size: ${emailContent.length} bytes`);
    console.log(`📋 Headers found: ${headers.length}`);
  } catch (error) {
    logger.error("Error processing S3 object", {
      error: error instanceof Error ? error.message : "Unknown error",
      bucket: bucketName,
      key: objectKey,
    });
    throw error;
  }
};
