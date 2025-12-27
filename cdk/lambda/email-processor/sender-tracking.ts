import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { createHash } from "crypto";
import { Logger } from "@aws-lambda-powertools/logger";

// Initialize DynamoDB client
const ddbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(ddbClient);

// Initialize logger
const logger = new Logger({ serviceName: "sender-tracking" });

// Environment variables
const SENDER_TABLE_NAME = process.env.SENDER_TABLE_NAME!;

export interface SenderRecord {
  senderId: string;
  email: string;
  usageCount: number;
  firstSeen: string;
  lastSeen: string;
}

export interface TrackingResult {
  record: SenderRecord;
  isNewSender: boolean;
  isHighVolume: boolean;
}

/**
 * Generate a consistent sender ID from email address using SHA256
 */
export const generateSenderId = (email: string): string => {
  return createHash("sha256").update(email.toLowerCase().trim()).digest("hex");
};

/**
 * Track sender statistics in DynamoDB
 */
export const trackSender = async (
  senderEmail: string,
  receivedAt: string,
): Promise<TrackingResult> => {
  const senderId = generateSenderId(senderEmail);
  const normalizedEmail = senderEmail.toLowerCase().trim();

  logger.info("Tracking sender", {
    senderId: senderId.substring(0, 16) + "...", // Log partial hash for security
    email: normalizedEmail,
  });

  try {
    // Try to get existing record
    const getResponse = await docClient.send(
      new GetCommand({
        TableName: SENDER_TABLE_NAME,
        Key: { senderId },
      }),
    );

    let isNewSender = false;
    let isHighVolume = false;

    if (getResponse.Item) {
      // Update existing record
      const updateResponse = await docClient.send(
        new UpdateCommand({
          TableName: SENDER_TABLE_NAME,
          Key: { senderId },
          UpdateExpression:
            "SET usageCount = usageCount + :inc, lastSeen = :lastSeen",
          ExpressionAttributeValues: {
            ":inc": 1,
            ":lastSeen": receivedAt,
          },
          ReturnValues: "ALL_NEW",
        }),
      );

      const updatedRecord = updateResponse.Attributes as SenderRecord;

      // Check if this is high volume (more than 10 emails)
      isHighVolume = updatedRecord.usageCount > 10;

      logger.info("Updated sender record", {
        senderId: senderId.substring(0, 16) + "...",
        usageCount: updatedRecord.usageCount,
        isHighVolume,
      });

      return {
        record: updatedRecord,
        isNewSender,
        isHighVolume,
      };
    } else {
      // Create new record
      isNewSender = true;
      const newRecord: SenderRecord = {
        senderId,
        email: normalizedEmail,
        usageCount: 1,
        firstSeen: receivedAt,
        lastSeen: receivedAt,
      };

      await docClient.send(
        new PutCommand({
          TableName: SENDER_TABLE_NAME,
          Item: newRecord,
        }),
      );

      logger.info("Created new sender record", {
        senderId: senderId.substring(0, 16) + "...",
        isNewSender,
      });

      return {
        record: newRecord,
        isNewSender,
        isHighVolume,
      };
    }
  } catch (error) {
    logger.error("Error tracking sender", {
      error: error instanceof Error ? error.message : "Unknown error",
      senderId: senderId.substring(0, 16) + "...",
    });
    throw error;
  }
};
