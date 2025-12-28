import {
  CodeBuildClient,
  StartBuildCommand,
  BatchGetBuildsCommand,
} from "@aws-sdk/client-codebuild";
import type { CloudFormationCustomResourceEvent, Context } from "aws-lambda";
import https from "https";
import { URL } from "url";

/**
 * Minimal cfnresponse implementation for CDK asset Lambdas
 */
class CfnResponse {
  static SUCCESS = "SUCCESS";
  static FAILED = "FAILED";

  static async send(
    event: CloudFormationCustomResourceEvent,
    context: Context,
    responseStatus: string,
    responseData: Record<string, any>,
    physicalResourceId?: string,
    reason?: string,
  ): Promise<void> {
    const responseBody = JSON.stringify({
      Status: responseStatus,
      Reason:
        reason ??
        `See the details in CloudWatch Log Stream: ${context.logStreamName}`,
      PhysicalResourceId: physicalResourceId ?? context.logStreamName,
      StackId: event.StackId,
      RequestId: event.RequestId,
      LogicalResourceId: event.LogicalResourceId,
      NoEcho: false,
      Data: responseData,
    });

    console.log("CFN response body:", responseBody);

    const url = new URL(event.ResponseURL);

    const options: https.RequestOptions = {
      hostname: url.hostname,
      port: 443,
      path: url.pathname + url.search,
      method: "PUT",
      headers: {
        "content-type": "",
        "content-length": Buffer.byteLength(responseBody),
      },
    };

    await new Promise<void>((resolve, reject) => {
      const req = https.request(options, (res) => {
        console.log("CFN response status:", res.statusCode);
        resolve();
      });

      req.on("error", (err) => {
        console.error("CFN response error:", err);
        reject(err);
      });

      req.write(responseBody);
      req.end();
    });
  }
}

const client = new CodeBuildClient({});

export const handler = async (
  event: CloudFormationCustomResourceEvent,
  context: Context,
): Promise<void> => {
  console.log("Received event:", JSON.stringify(event));

  try {
    // DELETE: nothing to clean up
    if (event.RequestType === "Delete") {
      await CfnResponse.send(event, context, CfnResponse.SUCCESS, {});
      return;
    }

    const projectName = event.ResourceProperties.ProjectName;
    if (!projectName) {
      throw new Error("ProjectName is required");
    }

    // Start build
    const startResp = await client.send(new StartBuildCommand({ projectName }));

    const buildId = startResp.build?.id;
    if (!buildId) {
      throw new Error("Failed to start CodeBuild project");
    }

    console.log(`Started build: ${buildId}`);

    // Max wait = remaining lambda time - 30s safety buffer
    const maxWaitSeconds = context.getRemainingTimeInMillis() / 1000 - 30;
    const startTime = Date.now();

    while (true) {
      if ((Date.now() - startTime) / 1000 > maxWaitSeconds) {
        await CfnResponse.send(event, context, CfnResponse.FAILED, {
          Error: "Build timeout",
        });
        return;
      }

      const buildResp = await client.send(
        new BatchGetBuildsCommand({ ids: [buildId] }),
      );

      const build = buildResp.builds?.[0];
      const status = build?.buildStatus;

      if (!status) {
        throw new Error("Unable to fetch build status");
      }

      console.log(`Build ${buildId} status: ${status}`);

      if (status === "SUCCEEDED") {
        await CfnResponse.send(
          event,
          context,
          CfnResponse.SUCCESS,
          { BuildId: buildId },
          buildId,
        );
        return;
      }

      if (["FAILED", "FAULT", "STOPPED", "TIMED_OUT"].includes(status)) {
        await CfnResponse.send(
          event,
          context,
          CfnResponse.FAILED,
          { Error: `Build failed: ${status}` },
          buildId,
        );
        return;
      }

      // wait 30s
      await new Promise((r) => setTimeout(r, 30_000));
    }
  } catch (err: any) {
    console.error("Unhandled error:", err);
    await CfnResponse.send(event, context, CfnResponse.FAILED, {
      Error: err.message ?? String(err),
    });
  }
};
