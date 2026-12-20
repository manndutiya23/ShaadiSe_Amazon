// Runs the web app's and the Node API's own code against optimizer payloads. It only reads apps/**.
//
//   node --experimental-transform-types tools/node_contract.mjs build <guests.csv> <request.json>
//   node --experimental-transform-types tools/node_contract.mjs check <directory of *.request.json / *.result.json>
//
// Normally called by tools/verify_workflow.py.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The apps are built by Vite/tsc, so their imports have no file extensions and import JSON without attributes.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && context.parentURL) {
      for (const suffix of [".ts", ".js"]) {
        const candidate = new URL(specifier.replace(/\.js$/, "") + suffix, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true };
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith(".json")) {
      const source = `export default ${readFileSync(fileURLToPath(url), "utf8")};`;
      return { format: "module", source, shortCircuit: true };
    }
    if (url.endsWith(".ts")) return next(url, { ...context, format: "module-typescript" });
    return next(url, context);
  },
});

const apps = new URL("../../../apps/", import.meta.url);
const load = (path) => import(new URL(path, apps).href);
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const [mode, first, second] = process.argv.slice(2);

if (mode === "build") {
  const { parseCsv } = await load("web/src/lib/csv.ts");
  const { autoMapColumns, mappingProblems, validateRows } = await load("web/src/features/guests/guestCsv.ts");
  const { buildOptimizationRequest } = await load("web/src/features/seating/optimizerClient.ts");
  const { buildDemoVenue, DEMO_EVENT_ID } = await load("web/src/mocks/demoVenue.ts");

  const [headers, ...rows] = parseCsv(readFileSync(first, "utf8")).filter((row) => row.some((cell) => cell.trim()));
  const mapping = autoMapColumns(headers);
  const problems = mappingProblems(mapping);
  const results = validateRows(rows, mapping, { eventId: DEMO_EVENT_ID, existing: [] });
  const guests = results.flatMap((row) => (row.guest ? [row.guest] : []));
  const rejected = results.filter((row) => !row.guest);
  if (problems.length || !guests.length) {
    console.error(problems.join("\n") || "no valid guest rows");
    process.exit(1);
  }
  const venue = buildDemoVenue();
  const request = buildOptimizationRequest({ eventId: DEMO_EVENT_ID, venue, guests, mode: "mixed", constraints: [], existingAssignments: [] });
  writeFileSync(second, JSON.stringify(request));
  const seats = venue.tables.reduce((total, table) => total + table.capacity, 0);
  console.log(
    `web import: ${guests.length} guests accepted, ${rejected.length} rows rejected, ` +
      `${venue.tables.length} tables with ${seats} seats in the demo venue`,
  );
} else if (mode === "check") {
  const api = await load("api/src/routes/optimizations.ts");
  let failed = 0;
  const names = readdirSync(first).filter((f) => f.endsWith(".request.json")).map((f) => f.replace(".request.json", ""));
  for (const name of names.sort()) {
    const request = readJson(join(first, `${name}.request.json`));
    const result = readJson(join(first, `${name}.result.json`));
    const checks = {
      isOptimizationRequest: api.isOptimizationRequest(request, request.eventId),
      isOptimizationResult: api.isOptimizationResult(result, request),
      hasValidAssignments: api.hasValidAssignments(request, result),
      hasPreservedLockedAssignments: api.hasPreservedLockedAssignments(request, result),
    };
    const bad = Object.entries(checks).filter(([, ok]) => !ok).map(([check]) => check);
    failed += bad.length ? 1 : 0;
    console.log(`Node API checks  ${name.padEnd(24)} ${bad.length ? `FAIL: ${bad.join(", ")}` : "PASS"}`);
  }
  process.exit(failed || !names.length ? 1 : 0);
} else {
  console.error("usage: node_contract.mjs build <csv> <out> | check <dir>");
  process.exit(2);
}
