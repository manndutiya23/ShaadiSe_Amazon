import { createApp } from "./app.js";
import { createGroqConstraintInterpreter } from "./services/groq-constraint-interpreter.js";
import { registerAiInterpretationRoutes } from "./routes/ai-interpretation.js";
import {
  registerOptimizationRoutes,
  type OptimizationRouteOptions,
} from "./routes/optimizations.js";

export function createLocalApp(options: OptimizationRouteOptions = {}) {
  return createApp((api) => {
    registerOptimizationRoutes(api, options);
    registerAiInterpretationRoutes(api, {
      interpreter: createGroqConstraintInterpreter(),
    });
  });
}

export const localApp = createLocalApp();
