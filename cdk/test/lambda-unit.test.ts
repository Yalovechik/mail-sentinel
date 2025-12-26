import { handler } from "../lambda/email-processor";
import { SQSEvent, Context } from "aws-lambda";

// Mock AWS SDK
jest.mock("@aws-sdk/client-s3");
jest.mock("@aws-lambda-powertools/logger");
jest.mock("@aws-lambda-powertools/tracer");
jest.mock("@aws-lambda-powertools/metrics");

const mockS3Client = {
  send: jest.fn(),
};

const mockLogger = {
  appendKeys: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
};

const mockMetrics = {
  addMetric: jest.fn(),
  publishStoredMetrics: jest.fn(),
};

// Sample email content for testing
const sampleEmailContent = `From: test@example.com
To: recipient@example.com
Subject: Test Email
Date: Wed, 01 Jan 2025 12:00:00 +0000
Content-Type: text/plain

This is a test email body.
It has multiple lines.

Best regards,
Test User`;

describe("Email Processor Lambda", () => {
  beforeEach(() => {
    jest.clearAllMocks();

    // Mock S3 response
    mockS3Client.send.mockResolvedValue({
      Body: {
        transformToByteArray: () =>
          Promise.resolve(Buffer.from(sampleEmailContent)),
      },
    });
  });

  const createSQSEvent = (bucketName: string, objectKey: string): SQSEvent => ({
    Records: [
      {
        messageId: "test-message-id",
        receiptHandle: "test-receipt-handle",
        body: JSON.stringify({
          Records: [
            {
              s3: {
                bucket: { name: bucketName },
                object: { key: objectKey },
              },
            },
          ],
        }),
        attributes: {
          ApproximateReceiveCount: "1",
          SentTimestamp: "1640995200000",
          SenderId: "test-sender",
          ApproximateFirstReceiveTimestamp: "1640995200000",
        },
        messageAttributes: {},
        md5OfBody: "test-md5",
        eventSource: "aws:sqs",
        eventSourceARN: "arn:aws:sqs:us-east-1:123456789012:test-queue",
        awsRegion: "us-east-1",
      },
    ],
  });

  const createContext = (): Context => ({
    callbackWaitsForEmptyEventLoop: false,
    functionName: "test-function",
    functionVersion: "1",
    invokedFunctionArn:
      "arn:aws:lambda:us-east-1:123456789012:function:test-function",
    memoryLimitInMB: "512",
    awsRequestId: "test-request-id",
    logGroupName: "/aws/lambda/test-function",
    logStreamName: "2025/01/01/[$LATEST]test-stream",
    getRemainingTimeInMillis: () => 30000,
    done: jest.fn(),
    fail: jest.fn(),
    succeed: jest.fn(),
  });

  test("should process email successfully", async () => {
    const event = createSQSEvent("test-bucket", "emails/test-email.eml");
    const context = createContext();

    await handler(event, context);

    expect(mockS3Client.send).toHaveBeenCalledTimes(1);
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.stringContaining("Processing SQS event"),
      expect.objectContaining({ recordCount: 1 }),
    );
  });

  test("should handle empty S3 body", async () => {
    mockS3Client.send.mockResolvedValue({ Body: null });

    const event = createSQSEvent("test-bucket", "emails/empty-email.eml");
    const context = createContext();

    await handler(event, context);

    expect(mockLogger.warn).toHaveBeenCalledWith(
      "Empty email body",
      expect.objectContaining({
        bucket: "test-bucket",
        key: "emails/empty-email.eml",
      }),
    );
  });

  test("should handle S3 errors gracefully", async () => {
    mockS3Client.send.mockRejectedValue(new Error("S3 access denied"));

    const event = createSQSEvent("test-bucket", "emails/error-email.eml");
    const context = createContext();

    await expect(handler(event, context)).rejects.toThrow();
    expect(mockLogger.error).toHaveBeenCalled();
  });
});
