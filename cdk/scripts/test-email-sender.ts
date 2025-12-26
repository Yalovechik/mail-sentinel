#!/usr/bin/env ts-node

import * as AWS from "aws-sdk";
import { v4 as uuidv4 } from "uuid";

// Configuration
const CONFIG = {
  region: process.env.AWS_REGION || "us-east-1",
  bucketName: process.env.EMAIL_BUCKET_NAME || "ms-emails-sandbox-730335237831",
  fromEmail: "test-sender@example.com",
  toEmail: "security@awsbyivan.com",
};

// Initialize AWS SDK
AWS.config.update({ region: CONFIG.region });
const s3 = new AWS.S3();

// Sample email templates
const EMAIL_TEMPLATES = {
  simple: {
    name: "Simple Text Email",
    content: `From: ${CONFIG.fromEmail}
To: ${CONFIG.toEmail}
Subject: Simple Test Email
Date: ${new Date().toUTCString()}
Message-ID: <${uuidv4()}@example.com>
Content-Type: text/plain

This is a simple test email with plain text content.

Testing basic email processing functionality.

Best regards,
Test System`,
  },

  complex: {
    name: "Complex Multipart Email",
    content: `From: "Test Sender" <${CONFIG.fromEmail}>
To: ${CONFIG.toEmail}
Cc: cc-recipient@example.com
Subject: =?utf-8?B?VGVzdCBFbWFpbCB3aXRoIEVuY29kaW5n?=
Date: ${new Date().toUTCString()}
Message-ID: <${uuidv4()}@example.com>
MIME-Version: 1.0
Content-Type: multipart/alternative; boundary="boundary123"

--boundary123
Content-Type: text/plain; charset=utf-8

This is the plain text version of the email.

Features being tested:
- Multipart content
- UTF-8 encoding
- CC recipients
- Display names

--boundary123
Content-Type: text/html; charset=utf-8

<html>
<body>
<h1>HTML Version</h1>
<p>This is the <strong>HTML</strong> version of the email.</p>
<ul>
<li>Multipart content</li>
<li>UTF-8 encoding</li>
<li>CC recipients</li>
<li>Display names</li>
</ul>
</body>
</html>

--boundary123--`,
  },

  suspicious: {
    name: "Suspicious Email (for security testing)",
    content: `From: ceo@company-fake.com
To: ${CONFIG.toEmail}
Subject: URGENT: Wire Transfer Required
Date: ${new Date().toUTCString()}
Message-ID: <${uuidv4()}@company-fake.com>
Content-Type: text/plain

URGENT BUSINESS PROPOSAL

Dear Finance Team,

I need you to process an urgent wire transfer immediately.

Amount: $50,000
Account: 123456789
Bank: Suspicious Bank Ltd.

This is confidential. Do not discuss with anyone.

Please confirm receipt and processing.

Best regards,
CEO (Definitely Real)

P.S. This is a test email for security analysis - not a real phishing attempt!`,
  },
};

async function uploadTestEmail(
  template: typeof EMAIL_TEMPLATES.simple,
  prefix: string = "test",
) {
  const timestamp = new Date().toISOString().split("T")[0].replace(/-/g, "/");
  const filename = `${prefix}-${Date.now()}-${uuidv4().substring(0, 8)}.eml`;
  const key = `emails/${timestamp}/${filename}`;

  try {
    console.log(`📤 Uploading: ${template.name}`);
    console.log(`📁 Key: ${key}`);

    await s3
      .putObject({
        Bucket: CONFIG.bucketName,
        Key: key,
        Body: template.content,
        ContentType: "message/rfc822",
        Metadata: {
          "test-type": prefix,
          "uploaded-at": new Date().toISOString(),
        },
      })
      .promise();

    console.log(`✅ Successfully uploaded to s3://${CONFIG.bucketName}/${key}`);
    return key;
  } catch (error) {
    console.error(`❌ Failed to upload ${template.name}:`, error);
    throw error;
  }
}

async function main() {
  console.log("🚀 MailSentinel Test Email Sender");
  console.log("================================");
  console.log(`📍 Region: ${CONFIG.region}`);
  console.log(`🪣 Bucket: ${CONFIG.bucketName}`);
  console.log("");

  const testType = process.argv[2] || "all";

  try {
    switch (testType) {
      case "simple":
        await uploadTestEmail(EMAIL_TEMPLATES.simple, "simple");
        break;

      case "complex":
        await uploadTestEmail(EMAIL_TEMPLATES.complex, "complex");
        break;

      case "suspicious":
        await uploadTestEmail(EMAIL_TEMPLATES.suspicious, "suspicious");
        break;

      case "all":
      default:
        console.log("📧 Uploading all test email types...\n");
        await uploadTestEmail(EMAIL_TEMPLATES.simple, "simple");
        await new Promise((resolve) => setTimeout(resolve, 2000)); // 2 second delay

        await uploadTestEmail(EMAIL_TEMPLATES.complex, "complex");
        await new Promise((resolve) => setTimeout(resolve, 2000));

        await uploadTestEmail(EMAIL_TEMPLATES.suspicious, "suspicious");
        break;
    }

    console.log("\n✅ Test emails uploaded successfully!");
    console.log("\n📋 Next steps:");
    console.log("1. Check CloudWatch logs for processing");
    console.log("2. Verify SQS messages were processed");
    console.log("3. Review Lambda function metrics");
    console.log("\n🔍 Monitor with:");
    console.log(
      `aws logs tail /aws/lambda/ms-mail-sentinel-email-processor-sandbox --follow`,
    );
  } catch (error) {
    console.error("\n❌ Test email upload failed:", error);
    process.exit(1);
  }
}

// Usage information
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`
Usage: npm run test:send-email [type]

Types:
  simple     - Send a simple plain text email
  complex    - Send a multipart email with HTML and encoding
  suspicious - Send a suspicious email for security testing
  all        - Send all email types (default)

Examples:
  npm run test:send-email
  npm run test:send-email simple
  npm run test:send-email complex
  npm run test:send-email suspicious

Environment Variables:
  AWS_REGION           - AWS region (default: us-east-1)
  EMAIL_BUCKET_NAME    - S3 bucket name for emails
`);
  process.exit(0);
}

main().catch(console.error);
