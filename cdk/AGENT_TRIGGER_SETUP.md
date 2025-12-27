# Agent Trigger Setup

Successfully implemented SNS fan-out pattern for agent triggering with a dedicated Lambda function.

## 🎯 Components Created

### **1. SNS Topic for Agent Triggering**
- **Name**: `ms-agent-trigger-{environment}`
- **Purpose**: Trigger agent processing after email analysis
- **Publisher**: Lambda1 (email-processor)
- **Subscriber**: Lambda3 (agent-trigger)

### **2. Agent Trigger Lambda Function**
- **Name**: `ms-agent-trigger-{environment}`
- **Purpose**: Simple logging function (future agent integration point)
- **Runtime**: Node.js 20.x with Lambda Powertools
- **Current Functionality**: Console logs received email data

### **3. Updated Email Processor**
- **Added**: SNS client and publishing logic
- **Publishes**: Processed email data to agent trigger topic
- **Error Handling**: Non-blocking SNS failures

## 🔄 Complete Architecture Flow

```
SES → S3 → SNS → SQS → Lambda1 (email-processor) → SNS → Lambda3 (agent-trigger)
              └─────→ Lambda2 (raw-email-processor)
```

### **Detailed Flow:**
1. **Email Arrives** → SES stores in S3
2. **S3 Event** → Triggers email processing SNS
3. **Fan-out #1** → SNS sends to SQS and Lambda2
4. **Lambda1** → Processes email via SQS
5. **Lambda1** → Publishes result to agent trigger SNS
6. **Lambda3** → Receives processed email data for agent triggering

## 📊 Message Structure

### **Agent Trigger Message:**
```json
{
  "messageId": "uuid-123",
  "bucket": "ms-emails-sandbox-account",
  "key": "emails/original-key.eml",
  "metadata": {
    "from": "sender@example.com",
    "to": ["recipient@awsbyivan.com"],
    "subject": "Email Subject",
    "receivedAt": "2025-01-15T10:30:00Z",
    "size": 12345,
    "sha256": "abc123...",
    "body": "Email content...",
    "attachments": [...]
  },
  "senderStats": {
    "senderId": "hash123...",
    "usageCount": 5,
    "isNewSender": false,
    "isHighVolume": false,
    "firstSeen": "2025-01-01T12:00:00Z"
  },
  "processedAt": "2025-01-15T10:30:15Z"
}
```

## 🤖 Agent Trigger Function

### **Current Implementation:**
```typescript
export const handler = async (event: SNSEvent, context: Context) => {
  console.log("🤖 Agent Trigger Function Called!");
  console.log("📧 Event received:", JSON.stringify(event, null, 2));
  
  // Parse email processing result
  const emailProcessingResult = JSON.parse(record.Sns.Message);
  
  console.log("🚀 Future agent will be triggered here!");
  console.log(`📨 Email from: ${emailProcessingResult.metadata?.from}`);
  console.log(`📝 Subject: ${emailProcessingResult.metadata?.subject}`);
  console.log(`📊 Sender usage count: ${emailProcessingResult.senderStats?.usageCount}`);
  console.log(`🆕 New sender: ${emailProcessingResult.senderStats?.isNewSender}`);
};
```

### **Future Integration Points:**
- **Agent API Calls**: Trigger external agent services
- **Workflow Orchestration**: Start complex processing workflows  
- **Risk Assessment**: Trigger security analysis based on sender stats
- **Real-time Alerts**: Send notifications for suspicious emails

## 📈 Monitoring & Metrics

### **New CloudWatch Metrics:**
- `AgentTriggerInvocations`: Count of agent trigger function calls
- `AgentTriggersProcessed`: Successfully processed triggers
- `AgentTriggerErrors`: Failed trigger processing
- `AgentTriggerMessagesSent`: Messages sent to agent trigger topic
- `AgentTriggerMessageErrors`: Failed SNS publishing attempts

### **Log Examples:**

#### **Email Processor Logs:**
```json
{
  "level": "INFO",
  "message": "Agent trigger message sent",
  "messageId": "uuid-123",
  "topicArn": "arn:aws:sns:us-east-1:account:ms-agent-trigger-sandbox"
}
```

#### **Agent Trigger Logs:**
```json
{
  "level": "INFO", 
  "message": "Agent trigger processed",
  "messageId": "sns-message-id",
  "emailMessageId": "uuid-123",
  "from": "sender@example.com",
  "subject": "Email Subject"
}
```

## 🚀 Deployment & Testing

### **New CDK Outputs:**
- `AgentTriggerTopicArn`: SNS topic ARN for agent triggering
- `AgentTriggerFunctionName`: Lambda function name for monitoring

### **Testing Commands:**
```bash
# Send test email
npm run test:send-email

# Monitor email processor (Lambda1)
npm run monitor:logs sandbox follow

# Monitor agent trigger (Lambda3)
aws logs tail /aws/lambda/ms-agent-trigger-sandbox --follow

# Check SNS topic
aws sns get-topic-attributes --topic-arn <AGENT_TRIGGER_TOPIC_ARN>
```

### **Expected Console Output:**
When an email is processed, you should see in Lambda3 logs:
```
🤖 Agent Trigger Function Called!
📧 Event received: { SNS event with email data }
🚀 Future agent will be triggered here!
📨 Email from: sender@example.com
📝 Subject: Test Email
📊 Sender usage count: 3
🆕 New sender: false
```

## 🔮 Future Agent Integration

### **Integration Possibilities:**
1. **Strands Agent API**: Call external agent services
2. **Security Analysis**: Trigger malware/phishing detection
3. **Content Classification**: AI-powered email categorization
4. **Workflow Automation**: Start business process workflows
5. **Real-time Notifications**: Alert systems for critical emails

### **Configuration Options:**
- **Conditional Triggering**: Only trigger for specific sender patterns
- **Priority Queuing**: Different processing for high-risk emails
- **Batch Processing**: Group multiple emails for efficient processing
- **Retry Logic**: Handle agent service failures gracefully

The agent trigger system is now ready for future integration with your agent services! 🎉