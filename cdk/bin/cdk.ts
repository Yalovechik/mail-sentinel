#!/usr/bin/env node
import * as cdk from "aws-cdk-lib/core";
import { MailSentinelStack } from "../lib/cdk-stack";

const app = new cdk.App();
const stackName = "mail-sentinel";

const sandboxEnv = {
  account: "730335237831",
  region: "us-east-1",
};

new MailSentinelStack(app, stackName, {
  env: sandboxEnv,
});
