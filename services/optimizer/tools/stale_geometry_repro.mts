// What happens to a saved seating plan when the venue is edited. Runs the Node API's own AWS app and the real optimizer
// handler; DynamoDB, S3 and Step Functions are replaced by memory, so nothing touches AWS. It only reads apps/**.
//
//   npm ci                                                   (repository root, once)
//   npx tsx services/optimizer/tools/stale_geometry_repro.mts
//
// PYTHON may name the interpreter; default is services/optimizer/.venv. Exit code 1 while some case has no way back
// to optimizing, 0 once every case has one, so it can also check a fix.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { SFNClient } from "@aws-sdk/client-sfn";

Object.assign(process.env, {
  AWS_REGION: "ap-south-1", AWS_ACCESS_KEY_ID: "local", AWS_SECRET_ACCESS_KEY: "local",
  SHAADISE_TABLE_NAME: "local-table", SHAADISE_BUCKET_NAME: "local-bucket",
  SHAADISE_OPTIMIZATION_STATE_MACHINE_ARN: "arn:aws:states:ap-south-1:000000000000:stateMachine:local",
});
console.info = console.warn = console.error = () => {}; // the API logs one JSON line per failure; the table says enough

const optimizerDir = fileURLToPath(new URL("..", import.meta.url));
const venvPython = [".venv/Scripts/python.exe", ".venv/bin/python"].map((p) => join(optimizerDir, p)).find(existsSync);
const python = process.env.PYTHON ?? venvPython ?? "python";
const work = mkdtempSync(join(tmpdir(), "shaadise-stale-"));

const HANDLER = `
import io, json, sys
from pathlib import Path
from app import handler
body = Path(sys.argv[2]).read_bytes()
class S3:
    def get_object(self, **kwargs): return {"Body": io.BytesIO(body), "ContentLength": len(body)}
class Context: aws_request_id = "local"
handler._get_s3_client = lambda: S3()
result = handler.handler(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")), Context())
Path(sys.argv[3]).write_text(json.dumps(result), encoding="utf-8")
`;
function runHandler(envelope: string, snapshot: Buffer): string {
  const [input, body, out] = ["input.json", "snapshot.json", "result.json"].map((name) => join(work, name));
  writeFileSync(input, envelope);
  writeFileSync(body, snapshot);
  execFileSync(python, ["-c", HANDLER, input, body, out], { cwd: optimizerDir, stdio: "pipe" });
  return readFileSync(out, "utf8");
}

// ---- AWS in memory: just the operations these routes use --------------------------------------------------------
const rows = new Map<string, any>();
const objects = new Map<string, Buffer>();
const executions = new Map<string, any>();
const key = (i: any) => `${i.PK}|${i.SK}`;
const clone = <T,>(v: T): T => (v === undefined ? v : structuredClone(v));
const failure = (name: string) => Object.assign(new Error(name), { name, CancellationReasons: [{ Code: "ConditionalCheckFailed" }] });
const pathOf = (path: string, names: any): string[] => path.trim().split(".").map((p) => names?.[p] ?? p);
const read = (item: any, path: string, names: any) => pathOf(path, names).reduce((v: any, p) => v?.[p], item);

function holds(input: any, item: any): boolean {
  if (!input.ConditionExpression) return true;
  const js = input.ConditionExpression
    .replace(/attribute_not_exists\([#\w.]+\)/g, () => String(!item))
    .replace(/attribute_exists\([#\w.]+\)/g, () => String(!!item))
    .replace(/([#\w.]+)\s*(=|<|>)\s*(:\w+)/g, (_m: string, p: string, op: string, v: string) => {
      const left = read(item, p, input.ExpressionAttributeNames);
      const right = input.ExpressionAttributeValues[v];
      return String(op === "=" ? left === right : op === "<" ? left < right : left > right);
    })
    .replace(/\bAND\b/g, "&&").replace(/\bOR\b/g, "||");
  return Function(`return (${js});`)();
}
function update(input: any) {
  const next = clone(rows.get(key(input.Key))) ?? { ...input.Key };
  const names = input.ExpressionAttributeNames;
  const term = (t: string): any => {
    const fallback = /^if_not_exists\(([^,]+),\s*(:\w+)\)$/.exec(t.trim());
    if (fallback) return read(next, fallback[1], names) ?? input.ExpressionAttributeValues[fallback[2]];
    return t.trim().startsWith(":") ? input.ExpressionAttributeValues[t.trim()] : read(next, t, names);
  };
  const set = /SET\s+(.*?)(\s+REMOVE\s+|$)/s.exec(input.UpdateExpression)?.[1];
  for (const part of set?.split(/,(?![^(]*\))/) ?? []) {
    const [left, right] = part.split("=");
    const path = pathOf(left, names);
    let at = next;
    for (const p of path.slice(0, -1)) at = at[p] ??= {};
    const [a, b] = right.split("+");
    at[path.at(-1)!] = clone(b === undefined ? term(a) : term(a) + term(b));
  }
  rows.set(key(input.Key), next);
  return next;
}
(DynamoDBDocumentClient.prototype as any).send = async (command: any) => {
  const name = command.constructor.name, input = command.input;
  if (name === "GetCommand") return { Item: clone(rows.get(key(input.Key))) };
  if (name === "PutCommand") {
    if (!holds(input, rows.get(key(input.Item)))) throw failure("ConditionalCheckFailedException");
    rows.set(key(input.Item), clone(input.Item));
    return {};
  }
  if (name === "UpdateCommand") {
    if (!holds(input, rows.get(key(input.Key)))) throw failure("ConditionalCheckFailedException");
    return { Attributes: clone(update(input)) };
  }
  if (name === "DeleteCommand") { rows.delete(key(input.Key)); return {}; }
  if (name === "TransactWriteCommand") {
    const items = input.TransactItems.map((t: any) => Object.entries(t)[0] as [string, any]);
    for (const [, op] of items) if (!holds(op, rows.get(key(op.Item ?? op.Key)))) throw failure("TransactionCanceledException");
    for (const [kind, op] of items) {
      if (kind === "Put") rows.set(key(op.Item), clone(op.Item));
      if (kind === "Update") update(op);
      if (kind === "Delete") rows.delete(key(op.Key));
    }
    return {};
  }
  if (name === "QueryCommand") {
    const match = /\S+\s*=\s*(:\w+)\s+AND\s+begins_with\(\S+?,\s*(:\w+)\)/.exec(input.KeyConditionExpression);
    if (!match || input.IndexName) throw new Error("unsupported query: " + input.KeyConditionExpression);
    const pk = input.ExpressionAttributeValues[match[1]], prefix = input.ExpressionAttributeValues[match[2]];
    let found = [...rows.values()].filter((r) => r.PK === pk && r.SK.startsWith(prefix)).sort((a, b) => (a.SK < b.SK ? -1 : 1));
    if (input.ScanIndexForward === false) found.reverse();
    if (input.ExclusiveStartKey) found = found.filter((r) => r.SK > input.ExclusiveStartKey.SK);
    const page = found.slice(0, input.Limit ?? found.length);
    return { Items: clone(page), LastEvaluatedKey: page.length < found.length ? { PK: pk, SK: page.at(-1).SK } : undefined };
  }
  throw new Error("unsupported DynamoDB call: " + name);
};
(S3Client.prototype as any).send = async (command: any) => {
  const name = command.constructor.name, input = command.input;
  if (name === "PutObjectCommand") { objects.set(input.Key, Buffer.from(input.Body)); return { VersionId: "v1" }; }
  const body = objects.get(input.Key);
  if (!body) throw failure("NoSuchKey");
  return { ContentLength: body.length, VersionId: "v1", Body: { transformToString: async () => body.toString("utf8") } };
};
let lastRun: { envelope: string; snapshot: Buffer } | null = null;
(SFNClient.prototype as any).send = async (command: any) => {
  const input = command.input;
  if (command.constructor.name !== "StartExecutionCommand") return clone(executions.get(input.executionArn));
  const arn = `arn:aws:states:ap-south-1:000000000000:execution:local:${input.name}`;
  const envelope = JSON.parse(input.input);
  lastRun = { envelope: input.input, snapshot: objects.get(envelope.snapshot.key)! };
  executions.set(arn, { status: "SUCCEEDED", output: runHandler(lastRun.envelope, lastRun.snapshot) });
  return { executionArn: arn };
};

// ---- the apps, imported after AWS is replaced ---------------------------------------------------------------------
const apps = "../../../apps";
const { awsApp } = await import(`${apps}/api/src/aws-app.js`);
const { buildDemoVenue } = await import(`${apps}/web/src/mocks/demoVenue.js`);
const { buildOptimizationRequest } = await import(`${apps}/web/src/features/seating/optimizerClient.js`);
const identity = { event: { requestContext: { authorizer: { jwt: { claims: { sub: "local-owner" } } } } } };

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any; label: string }> {
  const response = await awsApp.request(path, {
    method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  }, identity);
  const payload: any = await response.json().catch(() => ({}));
  return { status: response.status, body: payload, label: `${response.status}${payload.error ? " " + payload.error.code : ""}` };
}
const must = async (method: string, path: string, body?: unknown) => {
  const answer = await call(method, path, body);
  if (answer.status >= 300) throw new Error(`setup failed: ${method} ${path} -> ${answer.label} ${answer.body.error?.message}`);
  return answer.body;
};

/** A new event with the demo venue and 24 guests in 6 families. */
async function world() {
  const eventId = crypto.randomUUID(), venueId = crypto.randomUUID(), base = `/events/${eventId}`;
  await must("PUT", base, { name: "Repro wedding", venueId });
  const template = buildDemoVenue();
  const { createdAt: _c, updatedAt: _u, ...geometry } = template;
  let venue = (await must("PUT", `${base}/venue`, { ...geometry, id: venueId, eventId, geometryVersion: 1 })).venue;
  const guests: any[] = [];
  for (let i = 0; i < 24; i += 1) {
    guests.push((await must("POST", `${base}/guests`, {
      fullName: `Guest ${i + 1}`, ageGroup: "adult", familyGroupId: `family-${Math.floor(i / 4) + 1}`,
      relationshipToCouple: "Friend", dietaryPreference: "vegetarian",
    })).guest);
  }
  const edit = async (change: (v: any) => void) => {
    const { createdAt: _a, updatedAt: _b, ...next } = structuredClone(venue);
    change(next);
    venue = (await must("PUT", `${base}/venue`, { ...next, geometryVersion: venue.geometryVersion + 1 })).venue;
  };
  const optimize = async () => {
    const request = buildOptimizationRequest({ eventId, venue, guests, mode: "mixed", constraints: [], existingAssignments: [] });
    const started = await call("POST", `${base}/optimizations`, request);
    if (started.status === 202) await must("GET", `${base}/optimizations/${request.optimizationRunId}`);
    return { ...started, runId: request.optimizationRunId };
  };
  const draft = () => must("GET", `${base}/seating/draft`);
  const apply = async (runId?: string, replace?: boolean) => {
    const current = replace ? (await draft()).draft : null;
    return call("POST", `${base}/seating/draft`, {
      ...(runId ? { optimizationRunId: runId } : {}),
      ...(current ? { replaceDraftRevisionId: current.id, expectedDraftVersion: current.version } : {}),
    });
  };
  const publish = async () => {
    await must("POST", `${base}/seating/validate`, { expectedVersion: (await draft()).draft.version });
    const reviewed = (await draft()).draft;
    await must("POST", `${base}/seating/publish`, { revisionId: reviewed.id, expectedVersion: reviewed.version, acknowledgeWarnings: true });
    return reviewed.id as string;
  };
  const moveTable = () => edit((v) => { v.tables[0].position.x += 0.5; });
  return { base, edit, moveTable, optimize, draft, apply, publish };
}

const report: string[] = [];
const wayBack: Record<string, boolean> = {};
const row = (step: string, outcome: string) => report.push(`| ${step} | ${outcome} |`);
const section = (title: string) => report.push("", `### ${title}`, "", "| Step | Result |", "|---|---|");
const seated = async (w: Awaited<ReturnType<typeof world>>) => {
  const first = await w.optimize();
  await must("POST", `${w.base}/seating/draft`, { optimizationRunId: first.runId });
  return first.runId;
};

{
  section("A. Draft never published, then a table is moved");
  const w = await world();
  const applied = await seated(w);
  await w.moveTable();
  row("Optimize", (await w.optimize()).label);
  const checked = await call("POST", `${w.base}/seating/validate`, { expectedVersion: (await w.draft()).draft.version });
  row("Validate", `${checked.label}, blockers: ${checked.body.report?.issues.filter((i: any) => i.severity === "error").map((i: any) => i.code).join(", ")}`);
  row("New draft without a run", (await w.apply()).label);
  row("Replace draft with the run already applied", (await w.apply(applied, true)).label);
  const current = (await w.draft()).draft;
  const locked = await call("PATCH", `${w.base}/seating/assignments`, {
    revisionId: current.id, expectedVersion: current.version,
    operations: [{ type: "set_family_group_lock", familyGroupId: "family-1", locked: true }],
  });
  row("Edit the draft (lock a family)", `${locked.label}; draft stays on geometry ${(await w.draft()).draft.venueGeometryVersion}`);
  row("Reopen", (await call("POST", `${w.base}/seating/reopen`, { expectedVersion: (await w.draft()).draft.version })).label);
  const after = await w.optimize();
  wayBack.A = after.status === 202;
  row("Optimize after all of the above", after.label);
}
{
  section("B. As A, but a second run had been made before the edit and not applied");
  const w = await world();
  await seated(w);
  const spare = await w.optimize();
  await w.moveTable();
  row("Replace draft with the spare run", (await w.apply(spare.runId, true)).label);
  const after = await w.optimize();
  wayBack.B = after.status === 202;
  row("Optimize", after.label);
}
{
  section("C. Published plan, then a table is moved");
  const w = await world();
  await seated(w);
  const revisionId = await w.publish();
  const issued = await must("POST", `${w.base}/guest-invitations`, {});
  const token = new URLSearchParams(issued.invitations[0].guestLinkPath.split("?")[1]).get("token");
  row("Guest seat lookup before the edit", (await call("POST", "/guest-lookup", { lookupToken: token })).label);
  await w.moveTable();
  row("Guest seat lookup after the edit", (await call("POST", "/guest-lookup", { lookupToken: token })).label);
  row("Export the published plan", (await call("GET", `${w.base}/exports/source?source=published&revisionId=${revisionId}`)).label);
  row("Optimize", (await w.optimize()).label);
  row("New draft (copies the published seats)", (await w.apply()).label);
  const after = await w.optimize();
  wayBack.C = after.status === 202;
  row("Optimize", after.label);
  await w.publish();
  row("Guest seat lookup after publishing the new draft", (await call("POST", "/guest-lookup", { lookupToken: token })).label);
}
{
  section("D. Published plan, then an occupied table is removed");
  const w = await world();
  await seated(w);
  const revisionId = await w.publish();
  const published = await must("GET", `${w.base}/revisions/${revisionId}`);
  const gone = (published.assignments ?? [])[0]?.tableId;
  if (!gone) throw new Error("setup failed: no published assignments: " + Object.keys(published).join(","));
  await w.edit((v) => { v.tables = v.tables.filter((t: any) => t.id !== gone); });
  row("Optimize", (await w.optimize()).label);
  row("New draft (copies the published seats)", (await w.apply()).label);
  row("Roll back to the published revision", (await call("POST", `${w.base}/revisions/${revisionId}/rollback`, {})).label);
  row("Optimize", (await w.optimize()).label);
  const current = await w.draft();
  const stranded = current.assignments.filter((a: any) => a.tableId === gone);
  const used = new Set(current.assignments.map((a: any) => a.tableId));
  const target = (await must("GET", `${w.base}/venue`)).venue.tables.find((t: any) => !used.has(t.id) && t.capacity >= stranded.length).id;
  const moved = await call("PATCH", `${w.base}/seating/assignments`, {
    revisionId: current.draft?.id, expectedVersion: current.draft?.version,
    operations: stranded.map((a: any) => ({ type: "move_guest", guestId: a.guestId, targetTableId: target, overrideLocks: true })),
  });
  row(`Move the ${stranded.length} guests off the removed table to an empty one by hand`, moved.label);
  const after = await w.optimize();
  wayBack.D = after.status === 202;
  row("Optimize", after.label);
}
{
  section("E. Optimizer alone, given a locked seat at a table that no longer exists");
  const request = JSON.parse(lastRun!.snapshot.toString("utf8"));
  const guestId = request.guests[0].id;
  const { createHash } = await import("node:crypto");
  for (const locked of [true, false]) {
    request.existingAssignments = [{ guestId, tableId: crypto.randomUUID(), locked, source: "manual" }];
    const body = Buffer.from(JSON.stringify(request));
    const envelope = JSON.parse(lastRun!.envelope);
    envelope.snapshot.sha256 = createHash("sha256").update(body).digest("hex");
    const result = JSON.parse(runHandler(JSON.stringify(envelope), body));
    const again = result.assignments.some((a: any) => a.guestId === guestId);
    const reported = result.violations.map((v: any) => `${v.severity} ${v.code}`).join(", ") || "nothing reported";
    row(`${locked ? "Locked" : "Unlocked"} seat at a missing table`, `${result.status}, guest seated again: ${again}, ${reported}`);
  }
}

const stuck = Object.entries(wayBack).filter(([, ok]) => !ok).map(([name]) => name);
console.log(report.join("\n").trim());
console.log(`\nCases with no way back to optimizing: ${stuck.join(", ") || "none"}`);
process.exit(stuck.length ? 1 : 0);
