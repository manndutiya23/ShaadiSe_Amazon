import { serve } from "@hono/node-server";
import { localApp } from "./local-app.js";

const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "127.0.0.1";

serve({ fetch: localApp.fetch, port, hostname }, (info) => {
  console.info(`ShaadiSe API listening at http://${info.address}:${info.port}`);
});
