import { createApp } from "./app.js";
import { createAwsEventDataDependencies } from "./aws/aws-event-data-adapters.js";
import { createAwsExportDependencies } from "./aws/aws-export-adapters.js";
import { createAwsGuestLookupDependencies } from "./aws/aws-guest-lookup-adapters.js";
import { createAwsImportDependencies } from "./aws/aws-import-adapters.js";
import { createAwsOptimizationDependencies } from "./aws/aws-optimization-adapters.js";
import { createAwsSeatingDependencies } from "./aws/aws-seating-adapters.js";
import { registerAwsEventDataRoutes } from "./routes/aws-event-data.js";
import { registerAwsExportRoutes } from "./routes/aws-exports.js";
import { registerAwsGuestLookupRoutes } from "./routes/aws-guest-lookup.js";
import { registerAwsImportRoutes } from "./routes/aws-imports.js";
import { registerAwsOptimizationRoutes } from "./routes/aws-optimizations.js";
import { registerAwsSeatingRoutes } from "./routes/aws-seating.js";

// Production API composition. API Gateway verifies Cognito JWTs; each router
// uses the validated claims to enforce event ownership and coordinator access.
// The local C3 app remains separate and continues to use in-memory adapters.
export const awsApp = createApp((api) => {
  registerAwsEventDataRoutes(api, createAwsEventDataDependencies());
  registerAwsExportRoutes(api, createAwsExportDependencies());
  registerAwsGuestLookupRoutes(api, createAwsGuestLookupDependencies());
  registerAwsImportRoutes(api, createAwsImportDependencies());
  registerAwsSeatingRoutes(api, createAwsSeatingDependencies());
  registerAwsOptimizationRoutes(api, createAwsOptimizationDependencies());
});
