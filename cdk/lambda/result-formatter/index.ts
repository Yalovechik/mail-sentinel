import { SNSEvent, Context } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";
import { Tracer } from "@aws-lambda-powertools/tracer";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";

// Initialize Powertools
const logger = new Logger({ serviceName: "result-formatter" });
const tracer = new Tracer({ serviceName: "result-formatter" });
const metrics = new Metrics({
  namespace: "MailSentinel",
  serviceName: "result-formatter",
});

// Initialize AWS SDK clients
const snsClient = tracer.captureAWSv3Client(new SNSClient({}));

// Environment variables
const FORMATTED_RESULT_TOPIC_ARN = process.env.FORMATTED_RESULT_TOPIC_ARN!;

interface AgentResult {
  sessionId: string;
  emailMessageId: string;
  originalEmail: {
    from: string;
    subject: string;
    receivedAt: string;
  };
  agentResponse: string;
  processedAt: string;
  senderStats: {
    senderId: string;
    usageCount: number;
    isNewSender: boolean;
    isHighVolume: boolean;
    firstSeen: string;
  };
}

interface ParsedAgentResponse {
  overall_confidence: number;
  is_phishing: boolean;
  risk_level: string;
  key_indicators: string[];
  reasoning: string;
  processing_time: number;
  component_results: {
    ml_classifier: {
      signal: string;
      present: boolean;
      risk_level: string;
      reason: string;
      confidence: number;
      score: number;
    };
    bec_quad: {
      verdict: {
        label: string;
        confidence: string;
        score: number;
      };
      expert_analysis: {
        bec_quad_triggered: boolean;
        pattern: string[];
        explanation: string;
      };
    };
  };
}

export const handler = async (
  event: SNSEvent,
  context: Context,
): Promise<void> => {
  // Set correlation ID in logger persistent keys
  logger.appendKeys({ correlationId: context.awsRequestId });

  logger.info("Result formatter function invoked", {
    recordCount: event.Records.length,
  });

  // Add custom metric
  metrics.addMetric(
    "ResultFormatterInvocations",
    MetricUnit.Count,
    event.Records.length,
  );

  for (const record of event.Records) {
    await processResultRecord(record);
  }

  // Publish metrics
  metrics.publishStoredMetrics();
};

const processResultRecord = async (record: any): Promise<void> => {
  try {
    logger.info("Processing result record", {
      messageId: record.Sns.MessageId,
    });

    // Parse the agent result from SNS message
    const agentResult: AgentResult = JSON.parse(record.Sns.Message);

    // Parse the nested agent response JSON
    const parsedResponse: ParsedAgentResponse = JSON.parse(
      agentResult.agentResponse,
    );

    // Format the result into human-readable text
    const formattedResult = formatAgentResult(agentResult, parsedResponse);

    // Publish formatted result to SNS topic
    await snsClient.send(
      new PublishCommand({
        TopicArn: FORMATTED_RESULT_TOPIC_ARN,
        Message: formattedResult,
        Subject: `🛡️ MailSentinel Analysis: ${getRiskEmoji(parsedResponse.risk_level)} ${parsedResponse.risk_level.toUpperCase()} RISK - ${agentResult.originalEmail.subject}`,
      }),
    );

    logger.info("Formatted result published", {
      messageId: record.Sns.MessageId,
      emailMessageId: agentResult.emailMessageId,
      riskLevel: parsedResponse.risk_level,
      isPhishing: parsedResponse.is_phishing,
    });

    metrics.addMetric("ResultsFormatted", MetricUnit.Count, 1);
  } catch (error) {
    logger.error("Error processing result record", {
      error: error instanceof Error ? error.message : "Unknown error",
      messageId: record.Sns.MessageId,
    });

    metrics.addMetric("ResultFormattingErrors", MetricUnit.Count, 1);
    throw error;
  }
};

const getRiskEmoji = (riskLevel: string): string => {
  switch (riskLevel.toLowerCase()) {
    case "high":
      return "🚨";
    case "medium":
      return "⚠️";
    case "low":
      return "✅";
    default:
      return "ℹ️";
  }
};

const getSenderRiskEmoji = (
  senderStats: AgentResult["senderStats"],
): string => {
  if (senderStats.isNewSender) return "🆕";
  if (senderStats.isHighVolume) return "📈";
  return "👤";
};

const formatAgentResult = (
  agentResult: AgentResult,
  parsedResponse: ParsedAgentResponse,
): string => {
  const riskEmoji = getRiskEmoji(parsedResponse.risk_level);
  const senderEmoji = getSenderRiskEmoji(agentResult.senderStats);
  const phishingStatus = parsedResponse.is_phishing
    ? "🎣 PHISHING DETECTED"
    : "✅ LEGITIMATE";

  return `
🛡️ **MAILSENTINEL SECURITY ANALYSIS**
═══════════════════════════════════════

📧 **EMAIL DETAILS**
From: ${agentResult.originalEmail.from}
Subject: ${agentResult.originalEmail.subject}
Received: ${new Date(agentResult.originalEmail.receivedAt).toLocaleString()}

${riskEmoji} **SECURITY VERDICT**
Status: ${phishingStatus}
Risk Level: ${parsedResponse.risk_level.toUpperCase()}
Confidence: ${Math.round(parsedResponse.overall_confidence * 100)}%

🔍 **ANALYSIS SUMMARY**
${parsedResponse.reasoning}

⚠️ **KEY INDICATORS**
${
  parsedResponse.key_indicators.length > 0
    ? parsedResponse.key_indicators
        .map((indicator) => `• ${indicator.replace(/_/g, " ").toUpperCase()}`)
        .join("\n")
    : "• No suspicious indicators detected"
}

🤖 **ML CLASSIFIER RESULTS**
Verdict: ${parsedResponse.component_results.ml_classifier.present ? "SUSPICIOUS" : "LEGITIMATE"}
Confidence: ${Math.round(parsedResponse.component_results.ml_classifier.confidence * 100)}%
Risk Score: ${Math.round(parsedResponse.component_results.ml_classifier.score * 100)}%
Reason: ${parsedResponse.component_results.ml_classifier.reason}

🎯 **BEC ANALYSIS**
Label: ${parsedResponse.component_results.bec_quad.verdict.label.toUpperCase()}
Confidence: ${parsedResponse.component_results.bec_quad.verdict.confidence.toUpperCase()}
BEC Pattern Detected: ${parsedResponse.component_results.bec_quad.expert_analysis.bec_quad_triggered ? "YES" : "NO"}
Analysis: ${parsedResponse.component_results.bec_quad.expert_analysis.explanation}

${senderEmoji} **SENDER STATISTICS**
Email Count: ${agentResult.senderStats.usageCount} emails
Status: ${agentResult.senderStats.isNewSender ? "NEW SENDER" : "KNOWN SENDER"}
Volume: ${agentResult.senderStats.isHighVolume ? "HIGH VOLUME" : "NORMAL VOLUME"}
First Seen: ${new Date(agentResult.senderStats.firstSeen).toLocaleString()}

⏱️ **PROCESSING INFO**
Analysis Time: ${Math.round(parsedResponse.processing_time * 1000)}ms
Session ID: ${agentResult.sessionId.substring(0, 30)}...
Processed At: ${new Date(agentResult.processedAt).toLocaleString()}

═══════════════════════════════════════
🔒 Powered by MailSentinel Security Platform
`.trim();
};
