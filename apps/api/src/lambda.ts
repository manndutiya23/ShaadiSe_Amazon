import { handle } from "@hono/aws-lambda";
import { app } from "./app.js";

// API Gateway HTTP API Lambda adapter. This intentionally uses the plain app:
// the process-local C3 optimizer routes are mounted only by local-app.ts.
export const handler = handle(app);
