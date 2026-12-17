import { handle } from "@hono/aws-lambda";
import { app } from "./app.js";

// API Gateway HTTP API Lambda adapter. This does not create AWS resources.
export const handler = handle(app);
