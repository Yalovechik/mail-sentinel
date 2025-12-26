import {
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import { Logger } from "@aws-lambda-powertools/logger";
import { createHash } from "crypto";

// Initialize DynamoDB client
const dynamoClient = new DynamoDBClient({});

// Environment variables
const SENDER_TABLE_NAME = process.env.SENDER_TABLE_NAME!;

// Initialize logger for this module
const logger = new Logger({ serviceName: "sender-tracking" });

export interface SenderRecord {
  senderId: string;
  email: string;
  usageCount: number;
  firstSeen?: string;
  lastSeen?: string;
}

/**
 * Extract clean email address from complex format
 * Handles formats like: "Display Name" <email@domain.com> or email@domain.com
 */
export const extractCleanEmail = (emailString: string): string => {
  const emailRegex = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/;
  const match = emailString.match(emailRegex);
  return match ? match[1].toLowerCase() : emailString.toLowerCase();
};

/**
 * Generate senderId from email address using SHA256 hash
 */
export const generateSenderId = (email: string): string => {
  const cleanEmail = extractCleanEmail(email);
  return createHash("sha256").update(cleanEmail).digest("hex");
};

/**
 * Get sender record from DynamoDB by senderId
 */
export const getSenderRecord = async (
  senderId: string,
): Promise<SenderRecord | null> => {
  try {
    const command = new GetItemCommand({
      TableName: SENDER_TABLE_NAME,
      Key: {
        senderId: { S: senderId },
      },
    });

    const response = await dynamoClient.send(command);

    if (!response.Item) {
      return null;
    }

    return {
      senderId: response.Item.senderId.S!,
      email: response.Item.email.S!,
      usageCount: parseInt(response.Item.usageCount.N!),
      firstSeen: response.Item.firstSeen?.S,
      lastSeen: response.Item.lastSeen?.S,
    };
  } catch (error) {
    logger.error("Error getting sender record", {
      senderId,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    throw error;
  }
};

/**
 * Update or create sender record in DynamoDB
 * Increments usage count for existing senders or creates new record
 */
export const updateSenderRecord = async (
  email: string,
  timestamp: string,
): Promise<SenderRecord> => {
  const senderId = generateSenderId(email);
  const cleanEmail = extractCleanEmail(email);

  try {
    // Try to get existing record first
    const existingRecord = await getSenderRecord(senderId);

    if (existingRecord) {
      // Update existing record
      const command = new UpdateItemCommand({
        TableName: SENDER_TABLE_NAME,
        Key: {
          senderId: { S: senderId },
        },
        UpdateExpression:
          "SET usageCount = usageCount + :inc, lastSeen = :timestamp",
        ExpressionAttributeValues: {
          ":inc": { N: "1" },
          ":timestamp": { S: timestamp },
        },
        ReturnValues: "ALL_NEW",
      });

      const response = await dynamoClient.send(command);

      const updatedRecord: SenderRecord = {
        senderId: response.Attributes!.senderId.S!,
        email: response.Attributes!.email.S!,
        usageCount: parseInt(response.Attributes!.usageCount.N!),
        firstSeen: response.Attributes!.firstSeen?.S,
        lastSeen: response.Attributes!.lastSeen?.S,
      };

      logger.debug("Updated existing sender record", {
        senderId: updatedRecord.senderId.substring(0, 16) + "...",
        email: updatedRecord.email,
        usageCount: updatedRecord.usageCount,
      });

      return updatedRecord;
    } else {
      // Create new record
      const newRecord: SenderRecord = {
        senderId,
        email: cleanEmail,
        usageCount: 1,
        firstSeen: timestamp,
        lastSeen: timestamp,
      };

      const command = new PutItemCommand({
        TableName: SENDER_TABLE_NAME,
        Item: {
          senderId: { S: newRecord.senderId },
          email: { S: newRecord.email },
          usageCount: { N: newRecord.usageCount.toString() },
          firstSeen: { S: newRecord.firstSeen! },
          lastSeen: { S: newRecord.lastSeen! },
        },
      });

      await dynamoClient.send(command);

      logger.info("Created new sender record", {
        senderId: newRecord.senderId.substring(0, 16) + "...",
        email: newRecord.email,
        usageCount: newRecord.usageCount,
      });

      return newRecord;
    }
  } catch (error) {
    logger.error("Error updating sender record", {
      senderId: senderId.substring(0, 16) + "...",
      email: cleanEmail,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    throw error;
  }
};

/**
 * Track sender statistics for an email
 * Main entry point for sender tracking functionality
 */
export const trackSender = async (
  senderEmail: string,
  timestamp: string,
): Promise<{
  record: SenderRecord;
  isNewSender: boolean;
  isHighVolume: boolean;
}> => {
  try {
    const record = await updateSenderRecord(senderEmail, timestamp);
    const isNewSender = record.usageCount === 1;
    const isHighVolume = record.usageCount > 10;

    logger.info("Sender tracking completed", {
      senderId: record.senderId.substring(0, 16) + "...",
      email: record.email,
      usageCount: record.usageCount,
      isNewSender,
      isHighVolume,
    });

    return {
      record,
      isNewSender,
      isHighVolume,
    };
  } catch (error) {
    logger.error("Failed to track sender", {
      senderEmail,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    throw error;
  }
};
