import { createApp } from "./app.js";
import { createAwsEventDataDependencies } from "./aws/aws-event-data-adapters.js";
import { createAwsMemberDependencies } from "./aws/aws-member-adapters.js";
import { createAwsExportDependencies } from "./aws/aws-export-adapters.js";
import { createAwsGuestLookupDependencies } from "./aws/aws-guest-lookup-adapters.js";
import { createAwsImportDependencies } from "./aws/aws-import-adapters.js";
import { createAwsOptimizationDependencies } from "./aws/aws-optimization-adapters.js";
import { createAwsSeatingDependencies } from "./aws/aws-seating-adapters.js";
import { registerAwsEventDataRoutes } from "./routes/aws-event-data.js";
import { registerAwsMemberRoutes } from "./routes/aws-members.js";
import { registerAiInterpretationRoutes, createAwsAiEventAuthorizer } from "./routes/ai-interpretation.js";
import { registerAwsExportRoutes } from "./routes/aws-exports.js";
import { registerAwsGuestLookupRoutes } from "./routes/aws-guest-lookup.js";
import { registerAwsImportRoutes } from "./routes/aws-imports.js";
import { registerAwsOptimizationRoutes } from "./routes/aws-optimizations.js";
import { registerAwsSeatingRoutes } from "./routes/aws-seating.js";
import { createGroqConstraintInterpreter } from "./services/groq-constraint-interpreter.js";

export const awsApp = createApp((api) => {
  const eventData = createAwsEventDataDependencies();
  registerAwsEventDataRoutes(api, eventData);
  registerAwsMemberRoutes(api, createAwsMemberDependencies());
  registerAiInterpretationRoutes(api, {
    interpreter: createGroqConstraintInterpreter(),
    authorize: createAwsAiEventAuthorizer(eventData),
  });
  registerAwsExportRoutes(api, createAwsExportDependencies());
  registerAwsGuestLookupRoutes(api, createAwsGuestLookupDependencies());
  registerAwsImportRoutes(api, createAwsImportDependencies());
  registerAwsSeatingRoutes(api, createAwsSeatingDependencies());
  registerAwsOptimizationRoutes(api, createAwsOptimizationDependencies());
});
