# MailSentinel Testing Guide

Complete testing strategy for your MailSentinel infrastructure and Lambda functions.

## 🧪 Testing Levels

### 1. Unit Tests
Test individual Lambda function logic in isolation.

```bash
# Run unit tests
npm run test:unit

# Watch mode for development
npm run test -- --watch
```

**What it tests:**
- Email parsing logic
- Error handling
- AWS SDK mocking
- Input validation

### 2. Integration Tests
Test the complete AWS infrastructure integration.

```bash
# Run integration tests (requires deployed infrastructure)
npm run test:integration
```

**What it tests:**
- S3 → SQS → Lambda flow
- CloudWatch logging
- Lambda function health
- End-to-end email processing

### 3. Manual Testing
Send real test emails to verify the complete pipeline.

```bash
# Send all test email types
npm run test:send-email

# Send specific email type
npm run test:send-email simple
npm run test:send-email complex
npm run test:send-email suspicious
```

## 📊 Monitoring & Debugging

### Real-time Log Monitoring
```bash
# Follow logs in real-time
npm run monitor:logs sandbox follow

# Show recent logs
npm run monitor:logs sandbox recent

# Search for specific patterns
npm run monitor:logs sandbox search "ERROR"
npm run monitor:logs sandbox email
```

### CloudWatch Metrics
```bash
# Show function metrics
npm run monitor:logs sandbox metrics
```

## 🚀 Quick Testing Workflow

### Step 1: Deploy Infrastructure
```bash
# Deploy to sandbox environment
./deploy.sh sandbox
```

### Step 2: Run Unit Tests
```bash
npm install
npm run test:unit
```

### Step 3: Send Test Emails
```bash
# Set your bucket name (from CDK outputs)
export EMAIL_BUCKET_NAME="ms-emails-sandbox-730335237831"

# Send test emails
npm run test:send-email all
```

### Step 4: Monitor Processing
```bash
# Follow logs to see processing
npm run monitor:logs sandbox follow
```

### Step 5: Verify Results
Look for these log entries:
- ✅ `"Processing SQS event"`
- ✅ `"📧 Parsed Email Message"`
- ✅ `"Email processed successfully"`

## 🔍 Test Email Types

### Simple Email
- Plain text content
- Basic headers
- Single recipient

### Complex Email
- Multipart (text + HTML)
- UTF-8 encoding
- Multiple recipients (TO + CC)
- Display names

### Suspicious Email
- Phishing-like content
- Suspicious sender
- Urgent language
- For security testing

## 📋 Expected Test Results

### Successful Processing Log:
```json
{
  "level": "INFO",
  "message": "📧 Parsed Email Message",
  "emailMessage": {
    "messageId": "abc-123",
    "bucket": "ms-emails-sandbox-730335237831",
    "key": "emails/2025/01/01/test-email.eml",
    "metadata": {
      "from": "test@example.com",
      "to": ["recipient@awsbyivan.com"],
      "subject": "Test Email",
      "receivedAt": "2025-01-01T12:00:00Z",
      "size": 1234,
      "sha256": "abc123...",
      "body": "Email content..."
    }
  }
}
```

## 🛠️ Troubleshooting

### Common Issues:

#### 1. Lambda Function Not Found
```bash
# Check if function exists
aws lambda get-function --function-name ms-mail-sentinel-email-processor-sandbox
```

#### 2. S3 Access Denied
```bash
# Check bucket permissions
aws s3 ls s3://ms-emails-sandbox-730335237831/
```

#### 3. No SQS Messages
```bash
# Check SQS queue
aws sqs get-queue-attributes --queue-url <QUEUE_URL> --attribute-names All
```

#### 4. CloudWatch Logs Missing
```bash
# Check log group exists
aws logs describe-log-groups --log-group-name-prefix "/aws/lambda/ms-mail"
```

## 🎯 Performance Testing

### Load Testing
```bash
# Send multiple emails rapidly
for i in {1..10}; do
  npm run test:send-email simple &
done
wait
```

### Memory Usage Monitoring
```bash
# Monitor Lambda metrics
aws cloudwatch get-metric-statistics \
  --namespace AWS/Lambda \
  --metric-name MemoryUtilization \
  --dimensions Name=FunctionName,Value=ms-mail-sentinel-email-processor-sandbox \
  --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 300 \
  --statistics Average,Maximum
```

## 🔐 Security Testing

### Test Malicious Content
The suspicious email template includes:
- Phishing-like language
- Suspicious sender domains
- Urgent requests
- Financial content

### Verify Sanitization
Check that logs don't expose sensitive data:
- Full email bodies should not appear in CloudWatch
- Only metadata and partial hashes logged
- PII should be handled carefully

## 📈 Success Criteria

✅ **Unit Tests**: All tests pass  
✅ **Integration Tests**: End-to-end flow works  
✅ **Email Processing**: All email types parsed correctly  
✅ **Logging**: Structured logs appear in CloudWatch  
✅ **Metrics**: Lambda invocations recorded  
✅ **Error Handling**: Failures go to DLQ  
✅ **Performance**: Processing under 30 seconds  
✅ **Security**: No sensitive data in logs  

## 🚨 Emergency Debugging

If something goes wrong:

```bash
# 1. Check recent errors
npm run monitor:logs sandbox errors

# 2. Check Lambda function status
aws lambda get-function --function-name ms-mail-sentinel-email-processor-sandbox

# 3. Check SQS dead letter queue
aws sqs receive-message --queue-url <DLQ_URL>

# 4. Manual Lambda invocation
aws lambda invoke \
  --function-name ms-mail-sentinel-email-processor-sandbox \
  --payload file://test-payload.json \
  response.json
```