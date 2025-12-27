import { SNSEvent, Context } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";
import { Tracer } from "@aws-lambda-powertools/tracer";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import {
  BedrockAgentCoreClient,
  InvokeAgentRuntimeCommand,
} from "@aws-sdk/client-bedrock-agentcore";
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import { v4 as uuidv4 } from "uuid";

// Initialize Powertools
const logger = new Logger({ serviceName: "agent-trigger" });
const tracer = new Tracer({ serviceName: "agent-trigger" });
const metrics = new Metrics({
  namespace: "MailSentinel",
  serviceName: "agent-trigger",
});

// Initialize AWS SDK clients
const bedrockClient = tracer.captureAWSv3Client(
  new BedrockAgentCoreClient({ region: "us-east-1" }),
);
const snsClient = tracer.captureAWSv3Client(new SNSClient({}));

// Environment variables
const AGENT_RUNTIME_ARN =
  process.env.AGENT_RUNTIME_ARN ||
  "arn:aws:bedrock-agentcore:us-east-1:730335237831:runtime/ms_agent-8xQJVsBvXZ";
const AGENT_ENDPOINT = process.env.AGENT_ENDPOINT; // Optional endpoint qualifier
const AGENT_RESULT_TOPIC_ARN = process.env.AGENT_RESULT_TOPIC_ARN!;

export const handler = async (
  event: SNSEvent,
  context: Context,
): Promise<void> => {
  // Set correlation ID in logger persistent keys
  logger.appendKeys({ correlationId: context.awsRequestId });

  logger.info("Agent trigger function invoked", {
    recordCount: event.Records.length,
  });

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

    logger.info("Agent trigger processed", {
      messageId: record.Sns.MessageId,
      emailMessageId: emailProcessingResult.messageId,
      from: emailProcessingResult.metadata?.from,
      subject: emailProcessingResult.metadata?.subject,
    });

    // Prepare payload for Bedrock Agent Core
    const agentPayload = {
      email_body: emailProcessingResult.metadata?.body || "",
      subject: emailProcessingResult.metadata?.subject || "",
      sender: emailProcessingResult.metadata?.from || "",
      attachments: emailProcessingResult.metadata?.attachments || [],
      sender_stats: emailProcessingResult.senderStats || null,
      received_at: emailProcessingResult.metadata?.receivedAt || "",
    };

    // Generate a unique session ID (must be 33+ characters)
    const sessionId = `ms-agent-session-${uuidv4()}-${Date.now()}`;

    logger.info("Invoking Bedrock Agent Core", {
      sessionId: sessionId.substring(0, 20) + "...", // Log partial session ID
      agentRuntimeArn: AGENT_RUNTIME_ARN,
      payloadSize: JSON.stringify(agentPayload).length,
    });

    // Invoke Bedrock Agent Core
    const command = new InvokeAgentRuntimeCommand({
      runtimeSessionId: sessionId,
      agentRuntimeArn: AGENT_RUNTIME_ARN,
      qualifier: AGENT_ENDPOINT === "DEFAULT" ? undefined : AGENT_ENDPOINT,
      payload: new TextEncoder().encode(JSON.stringify(agentPayload)),
    });

    const response = await bedrockClient.send(command);

    // Process the response
    let agentResponse = "";
    if (response.response) {
      agentResponse = await response.response.transformToString();
    }

    logger.info("Bedrock Agent Core response received", {
      sessionId: sessionId.substring(0, 20) + "...",
      responseLength: agentResponse.length,
      emailMessageId: emailProcessingResult.messageId,
    });

    console.log("🤖 Agent Response:");
    console.log(agentResponse);

    // Publish agent response to SNS topic
    try {
      const agentResultMessage = {
        sessionId: sessionId,
        emailMessageId: emailProcessingResult.messageId,
        originalEmail: {
          from: emailProcessingResult.metadata?.from,
          subject: emailProcessingResult.metadata?.subject,
          receivedAt: emailProcessingResult.metadata?.receivedAt,
        },
        agentResponse: agentResponse,
        processedAt: new Date().toISOString(),
        senderStats: emailProcessingResult.senderStats,
      };

      await snsClient.send(
        new PublishCommand({
          TopicArn: AGENT_RESULT_TOPIC_ARN,
          Message: JSON.stringify(agentResultMessage),
          Subject: `Agent analysis complete: ${emailProcessingResult.metadata?.subject}`,
        }),
      );

      logger.info("Agent result published to SNS", {
        sessionId: sessionId.substring(0, 20) + "...",
        topicArn: AGENT_RESULT_TOPIC_ARN,
        emailMessageId: emailProcessingResult.messageId,
      });

      metrics.addMetric("AgentResultsPublished", MetricUnit.Count, 1);
    } catch (snsError) {
      logger.error("Failed to publish agent result", {
        error: snsError instanceof Error ? snsError.message : "Unknown error",
        sessionId: sessionId.substring(0, 20) + "...",
        emailMessageId: emailProcessingResult.messageId,
      });
      metrics.addMetric("AgentResultPublishErrors", MetricUnit.Count, 1);
      // Don't fail the entire process if SNS publishing fails
    }

    metrics.addMetric("AgentTriggersProcessed", MetricUnit.Count, 1);
    metrics.addMetric("AgentInvocationsSuccessful", MetricUnit.Count, 1);
  } catch (error) {
    logger.error("Error processing agent trigger record", {
      error: error instanceof Error ? error.message : "Unknown error",
      messageId: record.Sns.MessageId,
    });

    metrics.addMetric("AgentTriggerErrors", MetricUnit.Count, 1);
    metrics.addMetric("AgentInvocationErrors", MetricUnit.Count, 1);
    throw error;
  }
};
