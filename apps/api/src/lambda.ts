import { handle } from "@hono/aws-lambda";
import { awsApp } from "./aws-app.js";

// API Gateway HTTP API -> production Hono app. The app reads the validated
// JWT claims from the original API Gateway Lambda event.
export const handler = handle(awsApp);
