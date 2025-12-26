import * as AWS from "aws-sdk";
import { v4 as uuidv4 } from "uuid";

// Integration test configuration
const TEST_CONFIG = {
  region: process.env.AWS_REGION || "us-east-1",
  bucketName: process.env.TEST_BUCKET_NAME || "ms-emails-sandbox-test",
  queueUrl: process.env.TEST_QUEUE_URL,
  functionName:
    process.env.TEST_FUNCTION_NAME ||
    "ms-mail-sentinel-email-processor-sandbox",
};

describe("MailSentinel Integration Tests", () => {
  let s3: AWS.S3;
  let sqs: AWS.SQS;
  let lambda: AWS.Lambda;
  let cloudWatchLogs: AWS.CloudWatchLogs;

  beforeAll(() => {
    AWS.config.update({ region: TEST_CONFIG.region });
    s3 = new AWS.S3();
    sqs = new AWS.SQS();
    lambda = new AWS.Lambda();
    cloudWatchLogs = new AWS.CloudWatchLogs();
  });

  const sampleEmail = `From: test-sender@example.com
To: test-recipient@awsbyivan.com
Subject: Integration Test Email
Date: ${new Date().toUTCString()}
Message-ID: <${uuidv4()}@example.com>
Content-Type: text/plain

This is an integration test email.
Testing the complete email processing pipeline.

Features to test:
- Email parsing
- S3 storage
- SQS triggering
- Lambda processing
- CloudWatch logging

Best regards,
Integration Test Suite`;

  test("End-to-End: Upload email -> Process -> Verify logs", async () => {
    const testKey = `emails/integration-test-${Date.now()}.eml`;

    try {
      // 1. Upload test email to S3
      console.log("📤 Uploading test email to S3...");
      await s3
        .putObject({
          Bucket: TEST_CONFIG.bucketName,
          Key: testKey,
          Body: sampleEmail,
          ContentType: "message/rfc822",
        })
        .promise();

      // 2. Wait for processing (SQS -> Lambda)
      console.log("⏳ Waiting for Lambda processing...");
      await new Promise((resolve) => setTimeout(resolve, 10000)); // 10 second wait

      // 3. Check CloudWatch logs for processing confirmation
      console.log("📋 Checking CloudWatch logs...");
      const logGroupName = `/aws/lambda/${TEST_CONFIG.functionName}`;

      const logStreams = await cloudWatchLogs
        .describeLogStreams({
          logGroupName,
          orderBy: "LastEventTime",
          descending: true,
          limit: 5,
        })
        .promise();

      expect(logStreams.logStreams).toBeDefined();
      expect(logStreams.logStreams!.length).toBeGreaterThan(0);

      // 4. Get recent log events
      const latestStream = logStreams.logStreams![0];
      const logEvents = await cloudWatchLogs
        .getLogEvents({
          logGroupName,
          logStreamName: latestStream.logStreamName!,
          startTime: Date.now() - 60000, // Last minute
          limit: 50,
        })
        .promise();

      // 5. Verify processing occurred
      const processingLogs = logEvents.events?.filter(
        (event) =>
          event.message?.includes("Email processed successfully") ||
          event.message?.includes("Parsed Email Message"),
      );

      expect(processingLogs).toBeDefined();
      expect(processingLogs!.length).toBeGreaterThan(0);

      console.log("✅ Integration test passed!");
      console.log(`📧 Processed email: ${testKey}`);
      console.log(`📊 Found ${processingLogs!.length} processing log entries`);
    } catch (error) {
      console.error("❌ Integration test failed:", error);
      throw error;
    }
  }, 30000); // 30 second timeout

  test("Lambda Function Health Check", async () => {
    try {
      console.log("🔍 Checking Lambda function configuration...");

      const functionConfig = await lambda
        .getFunction({
          FunctionName: TEST_CONFIG.functionName,
        })
        .promise();

      expect(functionConfig.Configuration).toBeDefined();
      expect(functionConfig.Configuration!.State).toBe("Active");
      expect(functionConfig.Configuration!.Runtime).toBe("nodejs20.x");

      console.log("✅ Lambda function is healthy");
      console.log(
        `📦 Function size: ${functionConfig.Configuration!.CodeSize} bytes`,
      );
      console.log(`⚡ Memory: ${functionConfig.Configuration!.MemorySize} MB`);
      console.log(
        `⏱️ Timeout: ${functionConfig.Configuration!.Timeout} seconds`,
      );
    } catch (error) {
      console.error("❌ Lambda health check failed:", error);
      throw error;
    }
  });

  test("S3 Bucket Accessibility", async () => {
    try {
      console.log("🪣 Testing S3 bucket access...");

      const bucketLocation = await s3
        .getBucketLocation({
          Bucket: TEST_CONFIG.bucketName,
        })
        .promise();

      expect(bucketLocation.LocationConstraint).toBeDefined();

      // Test write permissions
      const testKey = `test/access-test-${Date.now()}.txt`;
      await s3
        .putObject({
          Bucket: TEST_CONFIG.bucketName,
          Key: testKey,
          Body: "Access test",
        })
        .promise();

      // Clean up test object
      await s3
        .deleteObject({
          Bucket: TEST_CONFIG.bucketName,
          Key: testKey,
        })
        .promise();

      console.log("✅ S3 bucket is accessible");
    } catch (error) {
      console.error("❌ S3 access test failed:", error);
      throw error;
    }
  });
});
