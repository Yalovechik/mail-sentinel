import { SQSEvent, SQSRecord, Context } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";
import { Tracer } from "@aws-lambda-powertools/tracer";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import { simpleParser, ParsedMail } from "mailparser";
import { v4 as uuidv4 } from "uuid";
import { createHash } from "crypto";
import {
  trackSender,
  SenderRecord,
  generateSenderId,
} from "./sender-tracking.js";
import { extractAndClassifyUrls, ClassifiedUrl } from "./email-parser.js";
import {
  classifyEmail,
  EmailClassification,
  publishClassificationMetrics,
} from "./email-classification.js";

// Initialize Powertools
const logger = new Logger({ serviceName: "mail-sentinel" });
const tracer = new Tracer({ serviceName: "mail-sentinel" });
const metrics = new Metrics({
  namespace: "MailSentinel",
  serviceName: "mail-sentinel",
});

// Initialize AWS SDK clients
const s3Client = tracer.captureAWSv3Client(new S3Client({}));
const snsClient = tracer.captureAWSv3Client(new SNSClient({}));

// Environment variables
const AGENT_TRIGGER_TOPIC_ARN = process.env.AGENT_TRIGGER_TOPIC_ARN!;
const CLEAN_BUCKET_NAME = process.env.CLEAN_BUCKET_NAME!;
const CLASSIFICATION_AGENT_RUNTIME_ARN =
  process.env.CLASSIFICATION_AGENT_RUNTIME_ARN!;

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
      s3Url: string;
      contentId?: string;
    }>;
    classifiedUrls?: ClassifiedUrl[];
    classification?: EmailClassification;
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
  publishClassificationMetrics();
};

const processEmailRecord = async (record: SQSRecord): Promise<void> => {
  try {
    logger.info("Processing SQS record", { messageId: record.messageId });

    // Parse SNS message from SQS message body (SNS → SQS → Lambda flow)
    const snsMessage = JSON.parse(record.body);

    // Extract S3 event from SNS message
    const s3Event = JSON.parse(snsMessage.Message);

    if (!s3Event.Records || s3Event.Records.length === 0) {
      logger.warn("No S3 records found in SNS message", {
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

    // Extract and classify URLs from the email
    const classifiedUrls = extractAndClassifyUrls(parsedEmail);

    // Classify the email using the classification agent
    const emailClassification = await classifyEmail(
      parsedEmail,
      CLASSIFICATION_AGENT_RUNTIME_ARN,
    );

    // Generate senderId for attachment storage path
    const senderId = generateSenderId(fromAddresses[0] || "unknown");

    // Process attachments and store in S3
    const attachmentsWithUrls = [];
    if (parsedEmail.attachments?.length) {
      for (const att of parsedEmail.attachments) {
        if (!att.content) continue;

        const s3Key = `attachments/${senderId}/${uuidv4()}-${att.filename || "unknown"}`;

        try {
          await s3Client.send(
            new PutObjectCommand({
              Bucket: CLEAN_BUCKET_NAME,
              Key: s3Key,
              Body: att.content,
              ContentType: att.contentType,
            }),
          );

          attachmentsWithUrls.push({
            filename: att.filename || "unknown",
            contentType: att.contentType || "application/octet-stream",
            size: att.size || att.content.length,
            s3Url: `s3://${bucketName}/${s3Key}`,
            contentId: att.contentId || undefined, // useful for inline images
          });

          logger.info("Attachment stored successfully", {
            filename: att.filename,
            size: att.size || att.content.length,
            s3Key: s3Key,
          });
        } catch (error) {
          logger.error("Failed to store attachment", {
            filename: att.filename,
            error: error instanceof Error ? error.message : "Unknown error",
          });
          // Continue processing other attachments even if one fails
        }
      }
    }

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
        ...(attachmentsWithUrls.length > 0 && {
          attachments: attachmentsWithUrls,
        }),
        ...(classifiedUrls.length > 0 && {
          classifiedUrls: classifiedUrls,
        }),
        ...(emailClassification && {
          classification: emailClassification,
        }),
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

    // Add URL extraction metrics
    if (classifiedUrls.length > 0) {
      metrics.addMetric(
        "UrlsExtracted",
        MetricUnit.Count,
        classifiedUrls.length,
      );

      const trackerUrls = classifiedUrls.filter((url) => url.isTracker);
      if (trackerUrls.length > 0) {
        metrics.addMetric(
          "TrackerUrlsDetected",
          MetricUnit.Count,
          trackerUrls.length,
        );
      }

      const credentialUrls = classifiedUrls.filter(
        (url) => url.intent === "credential_input",
      );
      if (credentialUrls.length > 0) {
        metrics.addMetric(
          "CredentialInputUrlsDetected",
          MetricUnit.Count,
          credentialUrls.length,
        );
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
      attachmentCount: attachmentsWithUrls.length,
      urlCount: classifiedUrls.length,
      sha256: emailMessage.metadata.sha256.substring(0, 16) + "...", // Log partial hash for security
      classification: emailClassification
        ? {
            category: emailClassification.category,
            confidence: emailClassification.confidence,
            language: emailClassification.language,
            language_confidence: emailClassification.language_confidence,
          }
        : null,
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

    // Publish to Agent Trigger SNS Topic
    try {
      const agentTriggerMessage = {
        ...emailMessage,
        senderStats: senderRecord
          ? {
              senderId: senderRecord.senderId.substring(0, 16) + "...",
              usageCount: senderRecord.usageCount,
              isNewSender: isNewSender,
              isHighVolume: isHighVolume,
              firstSeen: senderRecord.firstSeen,
            }
          : null,
        processedAt: new Date().toISOString(),
      };

      await snsClient.send(
        new PublishCommand({
          TopicArn: AGENT_TRIGGER_TOPIC_ARN,
          Message: JSON.stringify(agentTriggerMessage),
          Subject: `Email processed: ${emailMessage.metadata.subject}`,
        }),
      );

      logger.info("Agent trigger message sent", {
        messageId: emailMessage.messageId,
        topicArn: AGENT_TRIGGER_TOPIC_ARN,
      });

      metrics.addMetric("AgentTriggerMessagesSent", MetricUnit.Count, 1);
    } catch (snsError) {
      logger.error("Failed to send agent trigger message", {
        error: snsError instanceof Error ? snsError.message : "Unknown error",
        messageId: emailMessage.messageId,
      });
      // Don't fail the entire process if SNS publishing fails
      metrics.addMetric("AgentTriggerMessageErrors", MetricUnit.Count, 1);
    }
  } catch (error) {
    logger.error("Error processing S3 object", {
      error: error instanceof Error ? error.message : "Unknown error",
      bucket: bucketName,
      key: objectKey,
    });
    throw error;
  }
};
