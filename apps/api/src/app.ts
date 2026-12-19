import { randomUUID } from "node:crypto";
import { Hono } from "hono";

export type ApiGatewayEvent = {
  requestContext?: {
    authorizer?: {
      jwt?: {
        claims?: Record<string, unknown>;
      };
    };
  };
};

export type AppEnv = {
  Bindings: {
    // Present only in the AWS Lambda adapter. Local Hono requests can omit it.
    event?: ApiGatewayEvent;
  };
  Variables: {
    requestId: string;
  };
};

function errorEnvelope(code: string, message: string, requestId: string) {
  return {
    error: {
      code,
      message,
      details: [],
    },
    requestId,
  };
}

/**
 * Create the Hono application. Route registration is injectable so feature
 * routers and tests can be composed without adding test-only routes to prod.
 */
export function createApp(registerRoutes?: (api: Hono<AppEnv>) => void) {
  const api = new Hono<AppEnv>();

  // Generate IDs server-side. Do not trust a caller-supplied X-Request-Id.
  api.use("*", async (context, next) => {
    const requestId = randomUUID();
    context.set("requestId", requestId);
    context.header("X-Request-Id", requestId);
    await next();
  });

  api.get("/health", (context) => {
    return context.json({
      status: "ok",
      service: "shaadise-api",
      timestamp: new Date().toISOString(),
    });
  });

  registerRoutes?.(api);

  api.notFound((context) => {
    const requestId = context.get("requestId");
    return context.json(
      errorEnvelope("NOT_FOUND", "The requested resource was not found.", requestId),
      404,
      { "X-Request-Id": requestId },
    );
  });

  api.onError((error, context) => {
    const requestId = context.get("requestId");
    const errorName = error instanceof Error ? error.name : "UnknownError";
    const errorMessage = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack : undefined;

    // Keep diagnostic details in server logs, correlated by request ID.
    console.error(
      JSON.stringify({
        level: "error",
        event: "unhandled_api_error",
        requestId,
        errorName,
        errorMessage,
        ...(stack ? { stack } : {}),
      }),
    );

    return context.json(
      errorEnvelope(
        "INTERNAL_SERVER_ERROR",
        "An unexpected error occurred.",
        requestId,
      ),
      500,
      { "X-Request-Id": requestId },
    );
  });

  return api;
}

export const app = createApp();
