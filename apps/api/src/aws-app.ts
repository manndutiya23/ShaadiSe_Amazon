import { createApp } from "./app.js";
import { createAwsEventDataDependencies } from "./aws/aws-event-data-adapters.js";
import { createAwsImportDependencies } from "./aws/aws-import-adapters.js";
import { createAwsOptimizationDependencies } from "./aws/aws-optimization-adapters.js";
import { createAwsSeatingDependencies } from "./aws/aws-seating-adapters.js";
import { registerAwsEventDataRoutes } from "./routes/aws-event-data.js";
import { registerAwsImportRoutes } from "./routes/aws-imports.js";
import { registerAwsOptimizationRoutes } from "./routes/aws-optimizations.js";
import { registerAwsSeatingRoutes } from "./routes/aws-seating.js";

// Production API composition. API Gateway verifies Cognito JWTs; each router
// uses the validated claims to enforce event ownership and coordinator access.
// The local C3 app remains separate and continues to use in-memory adapters.
export const awsApp = createApp((api) => {
  registerAwsEventDataRoutes(api, createAwsEventDataDependencies());
  registerAwsImportRoutes(api, createAwsImportDependencies());
  registerAwsSeatingRoutes(api, createAwsSeatingDependencies());
  registerAwsOptimizationRoutes(api, createAwsOptimizationDependencies());
});
