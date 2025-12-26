import * as cdk from "aws-cdk-lib/core";

export interface EnvironmentConfig {
  removalPolicy: cdk.RemovalPolicy;
  autoDeleteObjects: boolean;
  logLevel: string;
  createSesIdentity: boolean;
}

export const getEnvironmentConfig = (
  environment: string,
): EnvironmentConfig => {
  switch (environment.toLowerCase()) {
    case "sandbox":
      return {
        createSesIdentity: false,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
        autoDeleteObjects: true,
        logLevel: "DEBUG",
      };
    case "dev":
      return {
        createSesIdentity: false,
        removalPolicy: cdk.RemovalPolicy.RETAIN,
        autoDeleteObjects: false,
        logLevel: "INFO",
      };
    default:
      // Default to sandbox for safety during development
      return {
        createSesIdentity: false,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
        autoDeleteObjects: true,
        logLevel: "INFO",
      };
  }
};

export const getCurrentEnvironment = (): string => {
  return process.env.ENVIRONMENT || process.env.NODE_ENV || "sandbox";
};
