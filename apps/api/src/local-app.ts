import { createApp } from "./app.js";
import {
  registerOptimizationRoutes,
  type OptimizationRouteOptions,
} from "./routes/optimizations.js";

/**
 * Compose the local C3 API. The in-memory optimizer workflow is intentionally
 * excluded from app.ts so the Lambda entrypoint cannot mount it by accident.
 */
export function createLocalApp(options: OptimizationRouteOptions = {}) {
  return createApp((api) => registerOptimizationRoutes(api, options));
}

export const localApp = createLocalApp();
