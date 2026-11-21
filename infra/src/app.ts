/** CDK entry (cdk.json: `npx tsx src/app.ts`). Region fixed to ap-south-1 (R10). Written, not deployed (A-04). */
import * as cdk from "aws-cdk-lib";
import { OrcheshStack } from "./stack.ts";

const app = new cdk.App();
const context = (key: string): string => {
  const v: unknown = app.node.tryGetContext(key);
  if (typeof v !== "string" || !v) throw new Error(`cdk context "${key}" is not set (cdk.json or -c ${key}=...)`);
  return v;
};
const optional = (key: string): string | undefined => {
  const v: unknown = app.node.tryGetContext(key);
  return typeof v === "string" && v ? v : undefined;
};

new OrcheshStack(app, "Orchesh", {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: "ap-south-1" },
  certificateArn: context("certificateArn"),
  appUrl: context("appUrl"),
  extensionOrigin: context("extensionOrigin"),
  mailFrom: optional("mailFrom"),
  minExtensionVersion: optional("minExtensionVersion"),
});
