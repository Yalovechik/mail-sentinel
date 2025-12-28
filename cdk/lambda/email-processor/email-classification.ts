import {
  BedrockAgentCoreClient,
  InvokeAgentRuntimeCommand,
} from "@aws-sdk/client-bedrock-agentcore";
import { Logger } from "@aws-lambda-powertools/logger";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import { ParsedMail } from "mailparser";
import { v4 as uuidv4 } from "uuid";

// Initialize logger and metrics for this module
const logger = new Logger({ serviceName: "email-classification" });
const metrics = new Metrics({
  namespace: "MailSentinel",
  serviceName: "email-classification",
});

// Initialize Bedrock Agent Core client
const bedrockAgentClient = new BedrockAgentCoreClient({ region: "us-east-1" });

export interface EmailClassification {
  category:
    | "personal"
    | "internal"
    | "transactional"
    | "newsletter"
    | "marketing"
    | "unknown";
  confidence: number;
  reasoning: string;
  language: string;
  language_confidence: number;
  structural_signals: {
    likely_has_many_links: boolean;
    contains_primary_call_to_action: boolean;
    bulk_indicators: boolean;
  };
}

// Helper function to extract email addresses from parsed mail objects
const extractEmailAddresses = (addressObj: any): string[] => {
  if (!addressObj) return [];

  if (Array.isArray(addressObj.value)) {
    return addressObj.value
      .map((addr: any) => addr.address || addr.text || "")
      .filter(Boolean);
  }

  if (addressObj.text) {
    return [addressObj.text];
  }

  if (typeof addressObj === "string") {
    return [addressObj];
  }

  return [];
};

/**
 * Classifies an email using the Bedrock Agent Core classification agent
 * @param parsedEmail - The parsed email object from mailparser
 * @param agentRuntimeArn - The ARN of the classification agent runtime
 * @returns EmailClassification object or null if classification fails
 */
export const classifyEmail = async (
  parsedEmail: ParsedMail,
  agentRuntimeArn: string,
): Promise<EmailClassification | null> => {
  try {
    // Prepare email content for classification
    const fromText = parsedEmail.from
      ? extractEmailAddresses(parsedEmail.from).join(", ")
      : "Unknown";
    const toText = parsedEmail.to
      ? extractEmailAddresses(parsedEmail.to).join(", ")
      : "Unknown";

    const emailContent = `
From: ${fromText}
To: ${toText}
Subject: ${parsedEmail.subject || "No Subject"}
Date: ${parsedEmail.date?.toISOString() || "Unknown"}

Body:
${parsedEmail.text || parsedEmail.html || "No content"}
    `.trim();

    // Generate a unique session ID (must be 33+ characters)
    const sessionId = `email-classification-${uuidv4()}`;

    // Prepare the payload for the agent
    const payload = {
      email_content: emailContent,
      prompt: "Please classify this email content",
    };

    const input = {
      runtimeSessionId: sessionId,
      agentRuntimeArn: agentRuntimeArn,
      payload: new TextEncoder().encode(JSON.stringify(payload)),
    };

    logger.info("Calling classification agent", {
      sessionId: sessionId,
      agentRuntimeArn: agentRuntimeArn,
      emailSubject: parsedEmail.subject,
    });

    const command = new InvokeAgentRuntimeCommand(input);
    const response = await bedrockAgentClient.send(command);

    if (!response.response) {
      logger.warn("No response from classification agent");
      return null;
    }

    const textResponse = await response.response.transformToString();
    logger.info("Classification agent response", { response: textResponse });

    // Parse the JSON response
    try {
      const classificationResult = JSON.parse(textResponse);

      // Validate the response structure
      if (
        classificationResult.status === "success" &&
        classificationResult.response
      ) {
        const classification = JSON.parse(classificationResult.response);

        // Add metrics for classification
        metrics.addMetric("EmailsClassified", MetricUnit.Count, 1);
        metrics.addMetric(
          `Category_${classification.category}`,
          MetricUnit.Count,
          1,
        );

        if (classification.language && classification.language !== "en") {
          metrics.addMetric(
            `Language_${classification.language}`,
            MetricUnit.Count,
            1,
          );
        }

        logger.info("Email classified successfully", {
          category: classification.category,
          confidence: classification.confidence,
          language: classification.language,
          sessionId: sessionId,
        });

        return classification;
      } else {
        logger.warn("Invalid classification response structure", {
          response: textResponse,
        });
        return null;
      }
    } catch (parseError) {
      logger.error("Failed to parse classification response", {
        error:
          parseError instanceof Error ? parseError.message : "Unknown error",
        response: textResponse,
      });
      return null;
    }
  } catch (error) {
    logger.error("Error calling classification agent", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
    metrics.addMetric("ClassificationErrors", MetricUnit.Count, 1);
    return null;
  }
};

/**
 * Publishes classification metrics to CloudWatch
 */
export const publishClassificationMetrics = (): void => {
  metrics.publishStoredMetrics();
};
