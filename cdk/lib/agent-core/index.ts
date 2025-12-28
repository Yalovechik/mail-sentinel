import * as cdk from "aws-cdk-lib";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambdaNodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as s3assets from "aws-cdk-lib/aws-s3-assets";
import * as codebuild from "aws-cdk-lib/aws-codebuild";
import { Construct } from "constructs/lib/construct";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { CustomResource } from "aws-cdk-lib";
import * as bedrockagentcore from "aws-cdk-lib/aws-bedrockagentcore";
import * as path from "path";
import * as crypto from "crypto";
import * as fs from "fs";

interface StrandsAgentsProps {
  agentName?: string;
  networkMode?: string;
  forceRebuild?: boolean;
}

class AgentCoreRole extends Construct {
  public readonly roleArn: string;

  constructor(scope: Construct, id: string) {
    super(scope, id);

    const { stackName, region, account } = cdk.Stack.of(this);

    const role = new iam.Role(this, "Role", {
      roleName: `${stackName}-agent-core-role`,
      assumedBy: new iam.ServicePrincipal("bedrock-agentcore.amazonaws.com"),
      inlinePolicies: {
        AgentCorePolicy: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              sid: "BedrockAccess",
              effect: iam.Effect.ALLOW,
              actions: [
                "bedrock:InvokeModel",
                "bedrock:InvokeModelWithResponseStream",
              ],
              resources: [
                "*", //@todo
              ],
            }),
            new iam.PolicyStatement({
              sid: "ECRAccess",
              effect: iam.Effect.ALLOW,
              actions: [
                "ecr:GetAuthorizationToken",
                "ecr:BatchCheckLayerAvailability",
                "ecr:GetDownloadUrlForLayer",
                "ecr:BatchGetImage",
              ],
              resources: ["*"], // GetAuthorizationToken requires "*"
            }),
            new iam.PolicyStatement({
              sid: "CloudWatchLogs",
              effect: iam.Effect.ALLOW,
              actions: [
                "logs:CreateLogGroup",
                "logs:CreateLogStream",
                "logs:PutLogEvents",
              ],
              resources: [
                `arn:aws:logs:${region}:${account}:log-group:/aws/bedrock-agentcore/*`,
              ],
            }),
          ],
        }),
      },
    });

    this.roleArn = role.roleArn;
  }
}

function calculateDirectoryHash(dirPath: string): string {
  /**
   * Calculate a hash of all files in a directory to detect changes
   */
  const hash = crypto.createHash("sha256");

  function addFilesToHash(currentPath: string) {
    const items = fs.readdirSync(currentPath, { withFileTypes: true });

    for (const item of items) {
      const fullPath = path.join(currentPath, item.name);

      if (item.isDirectory()) {
        // Skip node_modules and other common directories
        if (
          !["node_modules", ".git", "__pycache__", ".pytest_cache"].includes(
            item.name,
          )
        ) {
          addFilesToHash(fullPath);
        }
      } else {
        // Add file path and content to hash
        hash.update(fullPath);
        const content = fs.readFileSync(fullPath);
        hash.update(content);
      }
    }
  }

  try {
    addFilesToHash(dirPath);
    return hash.digest("hex").substring(0, 8); // Use first 8 characters
  } catch (error) {
    console.warn(`Warning: Could not calculate hash for ${dirPath}:`, error);
    // Fallback to timestamp if hash calculation fails
    return Date.now().toString();
  }
}

export class StrandsAgents extends Construct {
  public readonly ecrRepository: ecr.Repository;
  public readonly agentRuntime: bedrockagentcore.CfnRuntime;
  public readonly codeHash: string;

  constructor(scope: Construct, id: string, props: StrandsAgentsProps = {}) {
    super(scope, id);

    const { stackName, region, account } = cdk.Stack.of(this);
    const agentName = props.agentName || "basic-agent";
    const networkMode = props.networkMode || "PUBLIC";

    // Calculate hash of agent code directory for versioning
    const agentCodePath = path.join(__dirname, "agent-code");
    const codeHash = calculateDirectoryHash(agentCodePath);
    const imageTag = props.forceRebuild
      ? `${codeHash}-${Date.now()}`
      : codeHash;

    // Store the code hash for external access
    this.codeHash = codeHash;

    // ECR Repository
    this.ecrRepository = new ecr.Repository(this, "ECRRepository", {
      repositoryName: `${stackName}-${agentName}`,
      imageTagMutability: ecr.TagMutability.MUTABLE,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      emptyOnDelete: true,
      imageScanOnPush: true,
    });

    // S3 Asset for source code
    const sourceAsset = new s3assets.Asset(this, "SourceAsset", {
      path: path.join(__dirname, "agent-code"),
    });

    const codebuildRole = new iam.Role(this, "CodeBuildRole", {
      roleName: `${stackName}-codebuild-role`,
      assumedBy: new iam.ServicePrincipal("codebuild.amazonaws.com"),
      inlinePolicies: {
        CodeBuildPolicy: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              sid: "CloudWatchLogs",
              effect: iam.Effect.ALLOW,
              actions: [
                "logs:CreateLogGroup",
                "logs:CreateLogStream",
                "logs:PutLogEvents",
              ],
              resources: [
                `arn:aws:logs:${region}:${account}:log-group:/aws/codebuild/*`,
              ],
            }),
            new iam.PolicyStatement({
              sid: "ECRAccess",
              effect: iam.Effect.ALLOW,
              actions: [
                "ecr:BatchCheckLayerAvailability",
                "ecr:GetDownloadUrlForLayer",
                "ecr:BatchGetImage",
                "ecr:GetAuthorizationToken",
                "ecr:PutImage",
                "ecr:InitiateLayerUpload",
                "ecr:UploadLayerPart",
                "ecr:CompleteLayerUpload",
              ],
              // GetAuthorizationToken requires "*"
              resources: [this.ecrRepository.repositoryArn, "*"],
            }),
            new iam.PolicyStatement({
              sid: "S3SourceAccess",
              effect: iam.Effect.ALLOW,
              actions: ["s3:GetObject"],
              resources: [`${sourceAsset.bucket.bucketArn}/*`],
            }),
          ],
        }),
      },
    });

    // CodeBuild Project
    const buildProject = new codebuild.Project(this, "AgentImageBuildProject", {
      projectName: `${stackName}-${agentName}-build`,
      description: `Build ${agentName} Docker image for ${stackName}`,
      role: codebuildRole,
      environment: {
        buildImage: codebuild.LinuxArmBuildImage.AMAZON_LINUX_2_STANDARD_3_0,
        computeType: codebuild.ComputeType.LARGE,
        privileged: true,
      },
      source: codebuild.Source.s3({
        bucket: sourceAsset.bucket,
        path: sourceAsset.s3ObjectKey,
      }),
      buildSpec: codebuild.BuildSpec.fromObject({
        version: "0.2",
        phases: {
          pre_build: {
            commands: [
              "echo Logging in to Amazon ECR...",
              "aws ecr get-login-password --region $AWS_DEFAULT_REGION | docker login --username AWS --password-stdin $AWS_ACCOUNT_ID.dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com",
            ],
          },
          build: {
            commands: [
              "echo Build started on `date`",
              "echo Building the Docker image for ${agentName} ARM64...",
              "docker build -t $IMAGE_REPO_NAME:$IMAGE_TAG .",
              "docker tag $IMAGE_REPO_NAME:$IMAGE_TAG $AWS_ACCOUNT_ID.dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com/$IMAGE_REPO_NAME:$IMAGE_TAG",
            ],
          },
          post_build: {
            commands: [
              "echo Build completed on `date`",
              "echo Pushing the Docker image...",
              "docker push $AWS_ACCOUNT_ID.dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com/$IMAGE_REPO_NAME:$IMAGE_TAG",
              "echo ARM64 Docker image pushed successfully",
            ],
          },
        },
      }),
      environmentVariables: {
        AWS_DEFAULT_REGION: { value: region },
        AWS_ACCOUNT_ID: { value: account },
        IMAGE_REPO_NAME: { value: this.ecrRepository.repositoryName },
        IMAGE_TAG: { value: imageTag },
        STACK_NAME: { value: stackName },
      },
    });

    const buildTriggerFunction = new lambdaNodejs.NodejsFunction(
      this,
      "BuildTriggerFunction",
      {
        runtime: Runtime.NODEJS_22_X,
        entry: path.join(__dirname, "lambda/build-trigger-lambda/index.ts"),
        handler: "handler",
        timeout: cdk.Duration.minutes(15),
        bundling: {
          minify: true,
          sourceMap: true,
          target: "node18",
        },
        initialPolicy: [
          new iam.PolicyStatement({
            effect: iam.Effect.ALLOW,
            actions: ["codebuild:StartBuild", "codebuild:BatchGetBuilds"],
            resources: [buildProject.projectArn],
          }),
        ],
      },
    );

    const triggerBuild = new CustomResource(this, "TriggerImageBuild", {
      serviceToken: buildTriggerFunction.functionArn,
      properties: {
        ProjectName: buildProject.projectName,
        CodeHash: codeHash, // This will trigger rebuild when code changes
        ImageTag: imageTag,
      },
    });

    // AgentCore IAM Role
    const agentRole = new AgentCoreRole(this, "AgentCoreRole");

    // Create AgentCore Runtime
    this.agentRuntime = new bedrockagentcore.CfnRuntime(this, "AgentRuntime", {
      agentRuntimeName: `${stackName.replace(/-/g, "_")}_${agentName.replace(/-/g, "_")}`,
      agentRuntimeArtifact: {
        containerConfiguration: {
          containerUri: `${this.ecrRepository.repositoryUri}:${imageTag}`,
        },
      },
      networkConfiguration: {
        networkMode: networkMode,
      },
      protocolConfiguration: "HTTP",
      roleArn: agentRole.roleArn,
      description: `${agentName} runtime for ${stackName}`,
      environmentVariables: {
        AWS_DEFAULT_REGION: "us-east-1",
        AWS_REGION: "us-east-1",
      },
    });

    // Ensure image is built before runtime is created
    this.agentRuntime.node.addDependency(triggerBuild);
  }
}
