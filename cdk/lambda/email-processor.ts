import { SQSEvent, SQSRecord, Context } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";
import { Tracer } from "@aws-lambda-powertools/tracer";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { simpleParser, ParsedMail } from "mailparser";
import { v4 as uuidv4 } from "uuid";
import { createHash } from "crypto";
import { trackSender, SenderRecord } from "./sender-tracking";

// Initialize Powertools
const logger = new Logger({ serviceName: "mail-sentinel" });
const tracer = new Tracer({ serviceName: "mail-sentinel" });
const metrics = new Metrics({
  namespace: "MailSentinel",
  serviceName: "mail-sentinel",
});

// Initialize AWS SDK clients
const s3Client = tracer.captureAWSv3Client(new S3Client({}));

interface EmailMessage {
  messageId: string;
  bucket: string;
  key: string;
  metadata: {
    from: string;
    to: string[];
    subject: string;
    receivedAt: string;
    size: number;
    sha256: string;
    body: string;
    attachments?: Array<{
      filename: string;
      contentType: string;
      size: number;
    }>;
  };
}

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

// Helper function to extract email addresses from parsed mail objects
const extractEmailAddresses = (addressObj: any): string[] => {
  if (!addressObj) return [];

  if (Array.isArray(addressObj.value)) {
    return addressObj.value
      .map((addr: any) => addr.address || addr.text || "")
      .filter(Boolean);
  }

  if (addressObj.text) {
    return [addressObj.text];
  }

  if (typeof addressObj === "string") {
    return [addressObj];
  }

  return [];
};

export const handler = async (
  event: SQSEvent,
  context: Context,
): Promise<void> => {
  // Set correlation ID in logger persistent keys
  logger.appendKeys({ correlationId: context.awsRequestId });

  logger.info("Processing SQS event", {
    recordCount: event.Records.length,
  });

  // Add custom metric
  metrics.addMetric("EmailsReceived", MetricUnit.Count, event.Records.length);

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

    metrics.addMetric("EmailsProcessedSuccessfully", MetricUnit.Count, 1);
  } catch (error) {
    logger.error("Error processing email record", {
      error: error instanceof Error ? error.message : "Unknown error",
      messageId: record.messageId,
    });

    metrics.addMetric("EmailProcessingErrors", MetricUnit.Count, 1);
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

    // Convert stream to buffer for mailparser
    const emailBuffer = await response.Body.transformToByteArray();
    const emailContent = Buffer.from(emailBuffer);

    // Parse email using mailparser
    const parsedEmail: ParsedMail = await simpleParser(emailContent);

    // Generate messageId and calculate hash
    const messageId = uuidv4();
    const sha256 = createHash("sha256").update(emailContent).digest("hex");

    // Extract email addresses properly
    const fromAddresses = extractEmailAddresses(parsedEmail.from);
    const toAddresses = extractEmailAddresses(parsedEmail.to);
    const ccAddresses = extractEmailAddresses(parsedEmail.cc);
    const bccAddresses = extractEmailAddresses(parsedEmail.bcc);

    // Combine all recipient addresses
    const allRecipients = [...toAddresses, ...ccAddresses, ...bccAddresses];

    // Extract body text (prefer text over html)
    const bodyText = parsedEmail.text || parsedEmail.html || "";

    // Process attachments
    const attachments =
      parsedEmail.attachments?.map((att: any) => ({
        filename: att.filename || "unknown",
        contentType: att.contentType || "application/octet-stream",
        size: att.size || 0,
      })) || [];

    // Parse date to ISO string
    let receivedAt: string;
    try {
      receivedAt = parsedEmail.date?.toISOString() || new Date().toISOString();
    } catch {
      receivedAt = new Date().toISOString();
    }

    // Extract email metadata
    const emailMessage: EmailMessage = {
      messageId,
      bucket: bucketName,
      key: objectKey,
      metadata: {
        from: fromAddresses[0] || "unknown",
        to: allRecipients,
        subject: parsedEmail.subject || "No Subject",
        receivedAt,
        size: emailContent.length,
        sha256,
        body: bodyText,
        ...(attachments.length > 0 && { attachments }),
      },
    };

    // Track sender statistics in DynamoDB
    let senderRecord: SenderRecord | null = null;
    let isNewSender = false;
    let isHighVolume = false;

    if (fromAddresses.length > 0) {
      try {
        const trackingResult = await trackSender(fromAddresses[0], receivedAt);
        senderRecord = trackingResult.record;
        isNewSender = trackingResult.isNewSender;
        isHighVolume = trackingResult.isHighVolume;

        // Add metrics for sender tracking
        metrics.addMetric("SenderTracked", MetricUnit.Count, 1);
        if (isNewSender) {
          metrics.addMetric("NewSenderDetected", MetricUnit.Count, 1);
        }
        if (isHighVolume) {
          metrics.addMetric("HighVolumeSender", MetricUnit.Count, 1);
        }
      } catch (error) {
        logger.error("Failed to track sender", {
          senderEmail: fromAddresses[0],
          error: error instanceof Error ? error.message : "Unknown error",
        });
        // Don't fail the entire process if sender tracking fails
        metrics.addMetric("SenderTrackingErrors", MetricUnit.Count, 1);
      }
    }

    // Log the structured email message
    logger.info("📧 Parsed Email Message", {
      emailMessage: emailMessage,
    });

    logger.info("Email processed successfully", {
      messageId: emailMessage.messageId,
      bucket: bucketName,
      key: objectKey,
      from: emailMessage.metadata.from,
      to: emailMessage.metadata.to,
      subject: emailMessage.metadata.subject,
      size: emailMessage.metadata.size,
      bodyLength: emailMessage.metadata.body.length,
      attachmentCount: attachments.length,
      sha256: emailMessage.metadata.sha256.substring(0, 16) + "...", // Log partial hash for security
      senderStats: senderRecord
        ? {
            senderId: senderRecord.senderId.substring(0, 16) + "...", // Log partial hash
            usageCount: senderRecord.usageCount,
            isNewSender: isNewSender,
            isHighVolume: isHighVolume,
            firstSeen: senderRecord.firstSeen,
          }
        : null,
    });

    // TODO: Publish to SNS
    // await publishToSNS(emailMessage);
  } catch (error) {
    logger.error("Error processing S3 object", {
      error: error instanceof Error ? error.message : "Unknown error",
      bucket: bucketName,
      key: objectKey,
    });
    throw error;
  }
};
