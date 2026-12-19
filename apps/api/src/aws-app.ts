import { createApp } from "./app.js";
import { createAwsOptimizationDependencies } from "./aws/aws-optimization-adapters.js";
import { registerAwsOptimizationRoutes } from "./routes/aws-optimizations.js";

// This is the production API composition. API Gateway validates Cognito JWTs;
// the Hono routes use the verified claims to enforce event ownership/membership.
export const awsApp = createApp((api) => {
  registerAwsOptimizationRoutes(api, createAwsOptimizationDependencies());
});
