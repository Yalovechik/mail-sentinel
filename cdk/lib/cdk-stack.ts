import * as cdk from "aws-cdk-lib/core";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ses from "aws-cdk-lib/aws-ses";
import * as sesActions from "aws-cdk-lib/aws-ses-actions";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as sns from "aws-cdk-lib/aws-sns";
import * as snsSubscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaNodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as s3Notifications from "aws-cdk-lib/aws-s3-notifications";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as iam from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";
import * as path from "path";
import {
  getEnvironmentConfig,
  getCurrentEnvironment,
} from "../config/environment";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";

export class MailSentinelStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Get environment configuration
    const environment = getCurrentEnvironment();
    const config = getEnvironmentConfig(environment);

    const { account, region } = cdk.Stack.of(this);
    const prefix = "ms";
    const ifCreateSesIdentity = config.createSesIdentity;
    const emailSubscription = "Yalovechik2012@gmail.com";
    const emailDomain = "awsbyivan.com";
    const emailIdentArn =
      "arn:aws:ses:us-east-1:730335237831:identity/awsbyivan.com";

    if (ifCreateSesIdentity) {
      new ses.EmailIdentity(this, "SesDomainIdentity", {
        identity: ses.Identity.domain(emailDomain),
      });
    } else {
      ses.EmailIdentity.fromEmailIdentityArn(
        this,
        "ExistingEmailIdent",
        emailIdentArn,
      );
    }

    // S3 Bucket for storing raw emails
    const emailBucket = new s3.Bucket(this, "EmailBucket", {
      bucketName: `${prefix}-emails-${environment}-${account}`,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: config.removalPolicy,
      autoDeleteObjects: config.autoDeleteObjects,
    });

    // S3 Bucket for storing raw emails in organized structure
    const rawEmailBucket = new s3.Bucket(this, "RawEmailBucket", {
      bucketName: `mailsentinel-raw-emails-${environment}`,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: config.removalPolicy,
      autoDeleteObjects: config.autoDeleteObjects,
    });

    // S3 Bucket for storing clean emails
    const cleanBucket = new s3.Bucket(this, "CleanBucket", {
      bucketName: `${prefix}-clean-emails-${environment}-${account}`,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: config.removalPolicy,
      autoDeleteObjects: config.autoDeleteObjects,
    });

    // DynamoDB table for sender tracking
    const senderTable = new dynamodb.Table(this, "SenderTable", {
      tableName: `${prefix}-sender-tracking`,
      partitionKey: {
        name: "senderId",
        type: dynamodb.AttributeType.STRING,
      },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      pointInTimeRecovery: environment !== "sandbox", // Enable PITR for dev/prod
      removalPolicy: config.removalPolicy,
    });

    // SQS Queue for email processing
    const emailQueue = new sqs.Queue(this, "EmailQueue", {
      queueName: `${prefix}-mail-sentinel-email-queue-${environment}`,
      visibilityTimeout: cdk.Duration.minutes(5),
      retentionPeriod: cdk.Duration.days(14),
      removalPolicy: config.removalPolicy,
    });

    // Dead Letter Queue for failed processing
    const dlq = new sqs.Queue(this, "EmailDLQ", {
      queueName: `${prefix}-mail-sentinel-email-dlq-${environment}`,
      retentionPeriod: cdk.Duration.days(14),
      removalPolicy: config.removalPolicy,
    });

    // SNS Topic for email processing notifications
    const emailProcessingTopic = new sns.Topic(this, "EmailProcessingTopic", {
      topicName: `${prefix}-email-processing-${environment}`,
      displayName: "Email Processing Notifications",
    });

    // SNS Topic for agent triggering
    const agentTriggerTopic = new sns.Topic(this, "AgentTriggerTopic", {
      topicName: `${prefix}-agent-trigger-${environment}`,
      displayName: "Agent Trigger Notifications",
    });

    const agentResultTopic = new sns.Topic(this, "AgentResultTopic", {
      topicName: `${prefix}-agent-result-${environment}`,
      displayName: "Agent Result to email",
    });

    // SNS Topic for formatted results (human-readable)
    const formattedResultTopic = new sns.Topic(this, "FormattedResultTopic", {
      topicName: `${prefix}-formatted-result-${environment}`,
      displayName: "Formatted Result Notifications",
    });

    // Subscribe email to formatted results (human-readable)
    formattedResultTopic.addSubscription(
      new snsSubscriptions.EmailSubscription(emailSubscription),
    );

    // Lambda function for email processing
    const emailProcessorFunction = new lambdaNodejs.NodejsFunction(
      this,
      "EmailProcessor",
      {
        functionName: `${prefix}-mail-sentinel-email-processor-${environment}`,
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: path.join(__dirname, "../lambda/email-processor/index.ts"),
        handler: "handler",
        timeout: cdk.Duration.minutes(5),
        memorySize: 512,
        environment: {
          CLEAN_BUCKET_NAME: cleanBucket.bucketName,
          SENDER_TABLE_NAME: senderTable.tableName,
          AGENT_TRIGGER_TOPIC_ARN: agentTriggerTopic.topicArn,
          POWERTOOLS_SERVICE_NAME: "mail-sentinel",
          POWERTOOLS_LOG_LEVEL: config.logLevel,
          LOG_LEVEL: config.logLevel,
          ENVIRONMENT: environment,
        },
        bundling: {
          externalModules: ["@aws-lambda-powertools/commons", "@aws-sdk/*"],
          nodeModules: [
            "@aws-lambda-powertools/logger",
            "@aws-lambda-powertools/tracer",
            "@aws-lambda-powertools/metrics",
            "mailparser",
            "uuid",
          ],
        },
        deadLetterQueue: dlq,
      },
    );
    // Lambda function for email processing
    const emailProcessorFunctionTest = new lambdaNodejs.NodejsFunction(
      this,
      "EmailProcessorTest",
      {
        functionName: `${prefix}-mail-sentinel-email-processor-${environment}-test`,
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: path.join(__dirname, "../lambda/email-processor.ts"),
        handler: "handler",
        timeout: cdk.Duration.minutes(5),
        memorySize: 512,
        environment: {
          CLEAN_BUCKET_NAME: cleanBucket.bucketName,
          SENDER_TABLE_NAME: senderTable.tableName,
          AGENT_TRIGGER_TOPIC_ARN: agentTriggerTopic.topicArn,
          POWERTOOLS_SERVICE_NAME: "mail-sentinel",
          POWERTOOLS_LOG_LEVEL: config.logLevel,
          LOG_LEVEL: config.logLevel,
          ENVIRONMENT: environment,
        },
        bundling: {
          externalModules: ["@aws-lambda-powertools/commons", "@aws-sdk/*"],
          nodeModules: [
            "@aws-lambda-powertools/logger",
            "@aws-lambda-powertools/tracer",
            "@aws-lambda-powertools/metrics",
            "mailparser",
            "uuid",
          ],
        },
        deadLetterQueue: dlq,
      },
    );

    // Grant permissions
    emailBucket.grantRead(emailProcessorFunction);
    rawEmailBucket.grantWrite(emailProcessorFunction);
    emailQueue.grantConsumeMessages(emailProcessorFunction);
    senderTable.grantReadWriteData(emailProcessorFunction);
    emailProcessingTopic.grantPublish(emailProcessorFunction);
    agentTriggerTopic.grantPublish(emailProcessorFunction);
    cleanBucket.grantWrite(emailProcessorFunction);

    // Lambda function for raw email processing (Lambda2)
    const rawEmailProcessorFunction = new lambdaNodejs.NodejsFunction(
      this,
      "RawEmailProcessor",
      {
        functionName: `${prefix}-raw-email-processor-${environment}`,
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: path.join(__dirname, "../lambda/raw-email-processor/index.ts"),
        handler: "handler",
        timeout: cdk.Duration.minutes(5),
        memorySize: 512,
        environment: {
          RAW_EMAIL_BUCKET_NAME: rawEmailBucket.bucketName,
          POWERTOOLS_SERVICE_NAME: "raw-email-processor",
          POWERTOOLS_LOG_LEVEL: config.logLevel,
          LOG_LEVEL: config.logLevel,
          ENVIRONMENT: environment,
        },
        bundling: {
          externalModules: ["@aws-lambda-powertools/commons"],
          nodeModules: [
            "@aws-lambda-powertools/logger",
            "@aws-lambda-powertools/tracer",
            "@aws-lambda-powertools/metrics",
          ],
        },
        deadLetterQueue: dlq,
      },
    );

    // Grant permissions to Lambda2
    rawEmailBucket.grantReadWrite(rawEmailProcessorFunction);

    // Lambda function for agent triggering (Lambda3)
    const agentTriggerFunction = new lambdaNodejs.NodejsFunction(
      this,
      "AgentTriggerFunction",
      {
        functionName: `${prefix}-agent-trigger-${environment}`,
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: path.join(__dirname, "../lambda/agent-trigger/index.ts"),
        handler: "handler",
        timeout: cdk.Duration.minutes(5),
        memorySize: 512,
        environment: {
          POWERTOOLS_SERVICE_NAME: "agent-trigger",
          POWERTOOLS_LOG_LEVEL: config.logLevel,
          LOG_LEVEL: config.logLevel,
          ENVIRONMENT: environment,
          AGENT_RUNTIME_ARN:
            "arn:aws:bedrock-agentcore:us-east-1:730335237831:runtime/ms_agent-8xQJVsBvXZ",
          AGENT_ENDPOINT: "DEFAULT", // Optional endpoint qualifier
          AGENT_RESULT_TOPIC_ARN: agentResultTopic.topicArn,
        },
        bundling: {
          externalModules: ["@aws-lambda-powertools/commons", "@aws-sdk/*"],
          nodeModules: [
            "@aws-lambda-powertools/logger",
            "@aws-lambda-powertools/tracer",
            "@aws-lambda-powertools/metrics",
            "uuid",
          ],
        },
        deadLetterQueue: dlq,
      },
    );

    agentResultTopic.grantPublish(agentTriggerFunction);

    // Grant permissions to Lambda3 (Agent Trigger)
    // Add Bedrock Agent Core permissions
    agentTriggerFunction.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "bedrock-agentcore:InvokeAgentRuntime",
          "bedrock-agentcore:GetAgentRuntime",
        ],
        resources: [
          "arn:aws:bedrock-agentcore:us-east-1:730335237831:runtime/ms_agent-8xQJVsBvXZ",
          "arn:aws:bedrock-agentcore:us-east-1:730335237831:runtime/ms_agent-8xQJVsBvXZ/*",
        ],
      }),
    );

    // Grant SNS publish permissions for agent results
    agentResultTopic.grantPublish(agentTriggerFunction);

    // Lambda function for result formatting (Lambda4)
    const resultFormatterFunction = new lambdaNodejs.NodejsFunction(
      this,
      "ResultFormatterFunction",
      {
        functionName: `${prefix}-result-formatter-${environment}`,
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: path.join(__dirname, "../lambda/result-formatter/index.ts"),
        handler: "handler",
        timeout: cdk.Duration.minutes(2),
        memorySize: 256,
        environment: {
          POWERTOOLS_SERVICE_NAME: "result-formatter",
          POWERTOOLS_LOG_LEVEL: config.logLevel,
          LOG_LEVEL: config.logLevel,
          ENVIRONMENT: environment,
          FORMATTED_RESULT_TOPIC_ARN: formattedResultTopic.topicArn,
        },
        bundling: {
          externalModules: ["@aws-lambda-powertools/commons", "@aws-sdk/*"],
          nodeModules: [
            "@aws-lambda-powertools/logger",
            "@aws-lambda-powertools/tracer",
            "@aws-lambda-powertools/metrics",
          ],
        },
        deadLetterQueue: dlq,
      },
    );

    // Grant SNS publish permissions for formatted results
    formattedResultTopic.grantPublish(resultFormatterFunction);

    // SQS Event Source for Lambda1 (existing email processor)
    emailProcessorFunction.addEventSource(
      new SqsEventSource(emailQueue, {
        batchSize: 10,
        maxBatchingWindow: cdk.Duration.seconds(5),
      }),
    );

    // SNS Subscriptions
    // Lambda1 receives messages via SQS (existing flow: SNS → SQS → Lambda1)
    emailProcessingTopic.addSubscription(
      new snsSubscriptions.SqsSubscription(emailQueue),
    );

    // Lambda2 receives messages directly from SNS (SNS → Lambda2)
    emailProcessingTopic.addSubscription(
      new snsSubscriptions.LambdaSubscription(rawEmailProcessorFunction),
    );

    // Lambda3 (Agent Trigger) receives messages from agent trigger topic
    agentTriggerTopic.addSubscription(
      new snsSubscriptions.LambdaSubscription(agentTriggerFunction),
    );

    // Lambda4 (Result Formatter) receives messages from agent result topic
    agentResultTopic.addSubscription(
      new snsSubscriptions.LambdaSubscription(resultFormatterFunction),
    );

    // S3 notification to SNS when new email arrives (S3 → SNS → Lambda1 & Lambda2)
    emailBucket.addEventNotification(
      s3.EventType.OBJECT_CREATED,
      new s3Notifications.SnsDestination(emailProcessingTopic),
      { prefix: "emails/" },
    );

    // SES Receipt Rule Set
    const ruleSet = new ses.ReceiptRuleSet(this, "EmailRuleSet", {
      receiptRuleSetName: `${prefix}-mail-sentinel-rules-${environment}`,
    });

    // SES Receipt Rule
    new ses.ReceiptRule(this, "EmailReceiptRule", {
      ruleSet: ruleSet,
      recipients: ["security@awsbyivan.com"],
      actions: [
        new sesActions.S3({
          bucket: emailBucket,
          objectKeyPrefix: "emails/",
        }),
      ],
    });

    // Outputs
    new cdk.CfnOutput(this, "Environment", {
      value: environment,
      description: "Deployment environment",
    });

    new cdk.CfnOutput(this, "EmailBucketName", {
      value: emailBucket.bucketName,
      description: "S3 Bucket for storing emails",
    });

    new cdk.CfnOutput(this, "EmailQueueUrl", {
      value: emailQueue.queueUrl,
      description: "SQS Queue URL for email processing",
    });

    new cdk.CfnOutput(this, "LambdaFunctionName", {
      value: emailProcessorFunction.functionName,
      description: "Lambda function for email processing",
    });

    new cdk.CfnOutput(this, "SenderTableName", {
      value: senderTable.tableName,
      description: "DynamoDB table for sender tracking",
    });

    new cdk.CfnOutput(this, "RawEmailBucketName", {
      value: rawEmailBucket.bucketName,
      description: "S3 Bucket for storing raw emails",
    });

    new cdk.CfnOutput(this, "EmailProcessingTopicArn", {
      value: emailProcessingTopic.topicArn,
      description: "SNS Topic for email processing notifications",
    });

    new cdk.CfnOutput(this, "RawEmailProcessorFunctionName", {
      value: rawEmailProcessorFunction.functionName,
      description: "Lambda function for raw email processing",
    });

    new cdk.CfnOutput(this, "AgentTriggerTopicArn", {
      value: agentTriggerTopic.topicArn,
      description: "SNS Topic for agent trigger notifications",
    });

    new cdk.CfnOutput(this, "AgentTriggerFunctionName", {
      value: agentTriggerFunction.functionName,
      description: "Lambda function for agent triggering",
    });

    new cdk.CfnOutput(this, "AgentResultTopicArn", {
      value: agentResultTopic.topicArn,
      description: "SNS Topic for agent result notifications",
    });

    new cdk.CfnOutput(this, "FormattedResultTopicArn", {
      value: formattedResultTopic.topicArn,
      description: "SNS Topic for formatted result notifications",
    });

    new cdk.CfnOutput(this, "ResultFormatterFunctionName", {
      value: resultFormatterFunction.functionName,
      description: "Lambda function for result formatting",
    });

    new cdk.CfnOutput(this, "SESRuleSetName", {
      value:
        ruleSet.receiptRuleSetName ||
        `${prefix}-mail-sentinel-rules-${environment}`,
      description: "SES Receipt Rule Set name",
    });

    // Add environment tag
    cdk.Tags.of(this).add("Environment", environment);
  }
}
