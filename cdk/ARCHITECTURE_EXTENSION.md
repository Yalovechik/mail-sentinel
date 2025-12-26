# Architecture Extension: SNS Fan-out Pattern

Extended the MailSentinel architecture to implement a fan-out pattern using SNS for parallel processing of emails.

## 🏗️ New Architecture Flow

### **Before (Simple Pipeline)**
```
SES → S3 → SQS → Lambda1 (email-processor)
```

### **After (Fan-out Pattern)**
```
SES → S3 → SNS → SQS → Lambda1 (email-processor)
              └─────→ Lambda2 (raw-email-processor)
```

## 🆕 New Components Added

### **1. SNS Topic**
- **Name**: `ms-email-processing-{environment}`
- **Purpose**: Fan-out notifications to multiple Lambda functions
- **Trigger**: S3 object creation events

### **2. Raw Email S3 Bucket**
- **Name**: `mailsentinel-raw-emails-{environment}`
- **Purpose**: Store raw emails in organized date structure
- **Path Structure**: `emails/raw/yyyy/mm/dd/{messageId}.eml`

### **3. Lambda2 (Raw Email Processor)**
- **Name**: `ms-raw-email-processor-{environment}`
- **Purpose**: Store raw emails in organized structure
- **Trigger**: SNS notifications
- **Runtime**: Node.js 20.x with Lambda Powertools

## 📊 Processing Flow Details

### **Step-by-Step Flow**
1. **Email Arrives** → SES receives email
2. **S3 Storage** → Email stored in original bucket
3. **S3 Event** → Triggers SNS notification
4. **SNS Fan-out** → Publishes to SQS and Lambda2
5. **SQS → Lambda1** → Processes email (existing SQS-based logic)
6. **SNS → Lambda2** → Stores raw email in organized structure

### **Lambda1 (email-processor.ts)**
- ✅ Receives SQS messages (unchanged logic)
- ✅ Parses email content
- ✅ Extracts metadata
- ✅ Stores attachments
- ✅ Tracks sender statistics
- ✅ Logs structured data

### **Lambda2 (raw-email-processor.ts)**
- ✅ Receives SNS messages directly
- ✅ Copies raw email to organized bucket
- ✅ Creates date-based folder structure
- ✅ Generates unique messageId
- ✅ Preserves original metadata
- ✅ Logs storage operations

## 🗂️ Raw Email Storage Structure

### **Organized Path Structure**
```
mailsentinel-raw-emails-{env}/
└── emails/
    └── raw/
        └── 2025/
            └── 01/
                └── 15/
                    ├── uuid1.eml
                    ├── uuid2.eml
                    └── uuid3.eml
```

### **File Metadata**
Each stored email includes metadata:
```json
{
  "originalBucket": "ms-emails-sandbox-account",
  "originalKey": "emails/original-key",
  "processedAt": "2025-01-15T10:30:00Z",
  "messageId": "uuid-generated-id"
}
```

## 🔧 Benefits of New Architecture

### **1. Parallel Processing**
- Both Lambda functions process emails simultaneously
- No dependency between processing workflows
- Better performance and scalability

### **2. Organized Storage**
- Raw emails stored in date-based structure
- Easy to locate emails by date
- Supports compliance and archival requirements

### **3. Fault Tolerance**
- If one Lambda fails, the other continues
- Independent error handling and DLQ
- Better system resilience

### **4. Extensibility**
- Easy to add more Lambda functions to SNS topic
- Supports future processing workflows
- Modular architecture

## 📈 Monitoring & Metrics

### **CloudWatch Metrics**
- `RawEmailProcessingRequests`: SNS events received
- `RawEmailsProcessedSuccessfully`: Successful storage operations
- `RawEmailsStored`: Count of emails stored
- `RawEmailSizeBytes`: Size of stored emails
- `RawEmailProcessingErrors`: Failed operations

### **Log Structure**
```json
{
  "level": "INFO",
  "message": "Raw email stored successfully",
  "messageId": "uuid-123",
  "sourceBucket": "ms-emails-sandbox-account",
  "rawEmailKey": "emails/raw/2025/01/15/uuid-123.eml",
  "size": 12345
}
```

## 🚀 Deployment Changes

### **New CDK Outputs**
- `RawEmailBucketName`: Name of raw email storage bucket
- `EmailProcessingTopicArn`: SNS topic ARN
- `RawEmailProcessorFunctionName`: Lambda2 function name

### **Updated Permissions**
- Lambda1: Added SNS publish permissions
- Lambda2: Read/write access to raw email bucket
- SNS: Permissions to invoke both Lambda functions

## 🧪 Testing the New Architecture

### **Send Test Email**
```bash
npm run test:send-email
```

### **Monitor Both Lambda Functions**
```bash
# Monitor Lambda1 (email processor)
npm run monitor:logs sandbox follow

# Monitor Lambda2 (raw email processor) 
aws logs tail /aws/lambda/ms-raw-email-processor-sandbox --follow
```

### **Verify Raw Email Storage**
```bash
# List stored raw emails
aws s3 ls s3://mailsentinel-raw-emails-sandbox/emails/raw/ --recursive

# Check today's emails
aws s3 ls s3://mailsentinel-raw-emails-sandbox/emails/raw/$(date +%Y/%m/%d)/
```

## 🔮 Future Enhancements

### **Potential Additional Lambda Functions**
- **Security Scanner**: Malware and phishing detection
- **Content Analyzer**: AI-powered content classification
- **Compliance Processor**: Regulatory compliance checks
- **Notification Service**: Real-time alerts and notifications

### **Advanced Features**
- **Batch Processing**: Process multiple emails together
- **Dead Letter Handling**: Advanced error recovery
- **Cross-Region Replication**: Disaster recovery
- **Data Lifecycle**: Automated archival and deletion

The new architecture provides a solid foundation for scalable, parallel email processing while maintaining the existing functionality! 🎉