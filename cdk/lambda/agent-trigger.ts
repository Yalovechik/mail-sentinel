import { SNSEvent, Context } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";
import { Tracer } from "@aws-lambda-powertools/tracer";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";

// Initialize Powertools
const logger = new Logger({ serviceName: "agent-trigger" });
const tracer = new Tracer({ serviceName: "agent-trigger" });
const metrics = new Metrics({
  namespace: "MailSentinel",
  serviceName: "agent-trigger",
});

export const handler = async (
  event: SNSEvent,
  context: Context,
): Promise<void> => {
  // Set correlation ID in logger persistent keys
  logger.appendKeys({ correlationId: context.awsRequestId });

  logger.info("Agent trigger function invoked", {
    recordCount: event.Records.length,
  });

  console.log("🤖 Agent Trigger Function Called!");
  console.log("📧 Event received:", JSON.stringify(event, null, 2));

  // Add custom metric
  metrics.addMetric(
    "AgentTriggerInvocations",
    MetricUnit.Count,
    event.Records.length,
  );

  for (const record of event.Records) {
    await processAgentTriggerRecord(record);
  }

  // Publish metrics
  metrics.publishStoredMetrics();
};

const processAgentTriggerRecord = async (record: any): Promise<void> => {
  try {
    logger.info("Processing agent trigger record", {
      messageId: record.Sns.MessageId,
    });

    // Parse the email processing result from SNS message
    const emailProcessingResult = JSON.parse(record.Sns.Message);

    console.log("📋 Email Processing Result:");
    console.log(JSON.stringify(emailProcessingResult, null, 2));

    // TODO: Future agent triggering logic will go here
    // For now, just log the received data
    logger.info("Agent trigger processed", {
      messageId: record.Sns.MessageId,
      emailMessageId: emailProcessingResult.messageId,
      from: emailProcessingResult.metadata?.from,
      subject: emailProcessingResult.metadata?.subject,
    });

    console.log("🚀 Future agent will be triggered here!");
    console.log(`📨 Email from: ${emailProcessingResult.metadata?.from}`);
    console.log(`📝 Subject: ${emailProcessingResult.metadata?.subject}`);
    console.log(
      `📊 Sender usage count: ${emailProcessingResult.senderStats?.usageCount}`,
    );
    console.log(
      `🆕 New sender: ${emailProcessingResult.senderStats?.isNewSender}`,
    );

    metrics.addMetric("AgentTriggersProcessed", MetricUnit.Count, 1);
  } catch (error) {
    logger.error("Error processing agent trigger record", {
      error: error instanceof Error ? error.message : "Unknown error",
      messageId: record.Sns.MessageId,
    });

    metrics.addMetric("AgentTriggerErrors", MetricUnit.Count, 1);
    throw error;
  }
};
