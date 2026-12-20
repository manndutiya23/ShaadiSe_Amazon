import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import {
  registerAwsGuestLookupRoutes,
} from "../src/routes/aws-guest-lookup.js";
import type {
  AwsGuestLookupDependencies,
  AwsGuestLookupPointerCondition,
  AwsGuestLookupKey,
} from "../src/aws/aws-guest-lookup-adapters.js";

const EVENT_ID = "20000000-0000-4000-8000-000000000301";
const GUEST_A = "10000000-0000-4000-8000-000000000301";
const GUEST_B = "10000000-0000-4000-8000-000000000302";
const OWNER_SUB = "guest-lookup-owner";
const COORDINATOR_SUB = "guest-lookup-coordinator";
const ownerEnv = { event: { requestContext: { authorizer: { jwt: { claims: { sub: OWNER_SUB } } } } } };
const coordinatorEnv = { event: { requestContext: { authorizer: { jwt: { claims: { sub: COORDINATOR_SUB } } } } } };

type Stored = Record<string, unknown> & { PK: string; SK: string; data?: Record<string, unknown> };
const key = (PK: string, SK: string) => `${PK}|${SK}`;

function setup() {
  const records = new Map<string, Stored>();
  let tick = 0;
  const deps: AwsGuestLookupDependencies = {
    tableName: "shaadise-test-table",
    getItem: async <T extends Record<string, unknown>>(PK: string, SK: string) =>
      (records.get(key(PK, SK)) as T | undefined) ?? null,
    queryItems: async <T extends Record<string, unknown>>(PK: string, prefix: string, limit: number, cursor?: AwsGuestLookupKey) => {
      const matching = [...records.values()]
        .filter((item) => item.PK === PK && item.SK.startsWith(prefix))
        .sort((a, b) => a.SK.localeCompare(b.SK));
      const start = cursor ? matching.findIndex((item) => item.SK === cursor.SK) + 1 : 0;
      const items = matching.slice(Math.max(start, 0), Math.max(start, 0) + limit);
      return {
        items: items as T[],
        ...(start + limit < matching.length && items.length
          ? { lastEvaluatedKey: { PK, SK: items[items.length - 1].SK } }
          : {}),
      };
    },
    createInvitation: async (lookupItem, pointerItem, condition: AwsGuestLookupPointerCondition) => {
      const lookupKey = key(String(lookupItem.PK), String(lookupItem.SK));
      const pointerKey = key(String(pointerItem.PK), String(pointerItem.SK));
      const currentLookup = records.get(lookupKey);
      const currentPointer = records.get(pointerKey);
      if (currentLookup) return false;
      if (condition.kind === "absent" && currentPointer) return false;
      if (condition.kind === "version" &&
        currentPointer?.data?.version !== condition.expected) return false;
      records.set(lookupKey, structuredClone(lookupItem) as Stored);
      records.set(pointerKey, structuredClone(pointerItem) as Stored);
      return true;
    },
    putVersionedItem: async (item, condition) => {
      const itemKey = key(String(item.PK), String(item.SK));
      const existing = records.get(itemKey);
      if (condition.kind === "absent" && existing) return false;
      if (condition.kind === "version" && existing?.data?.version !== condition.expected) return false;
      records.set(itemKey, structuredClone(item) as Stored);
      return true;
    },
    now: () => new Date(Date.UTC(2026, 11, 20, 10, 0, tick++)),
  };

  records.set(key(`EVENT#${EVENT_ID}`, "META"), {
    PK: `EVENT#${EVENT_ID}`, SK: "META", entityType: "EVENT",
    id: EVENT_ID, ownerCognitoSub: OWNER_SUB, venueId: "30000000-0000-4000-8000-000000000301",
    status: "active", name: "ShaadiSe Celebration",
  });
  records.set(key(`EVENT#${EVENT_ID}`, `MEMBER#${COORDINATOR_SUB}`), {
    PK: `EVENT#${EVENT_ID}`, SK: `MEMBER#${COORDINATOR_SUB}`, role: "coordinator",
  });
  for (const [id, fullName, status] of [
    [GUEST_A, "Aarav Sharma", "active"],
    [GUEST_B, "Meera Sharma", "cancelled"],
  ]) {
    records.set(key(`EVENT#${EVENT_ID}`, `GUEST#${id}`), {
      PK: `EVENT#${EVENT_ID}`, SK: `GUEST#${id}`, entityType: "GUEST",
      data: { id, eventId: EVENT_ID, fullName, status },
    });
  }
  const app = createApp((api) => registerAwsGuestLookupRoutes(api, deps));
  return { app, records };
}

async function requestJson(app: ReturnType<typeof createApp>, path: string, method: string, body?: unknown, env = ownerEnv) {
  const response = await app.request(`http://localhost${path}`, {
    method,
    ...(body === undefined ? {} : {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  }, env);
  return { response, body: await response.json() as Record<string, any> };
}

test("owner can issue one-time QR-ready links for active guests without storing raw tokens", async () => {
  const { app, records } = setup();
  const issued = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST");
  assert.equal(issued.response.status, 201);
  assert.equal(issued.body.issuedCount, 1);
  assert.equal(issued.body.skippedCount, 1);
  assert.equal(issued.body.invitations[0].guestId, GUEST_A);
  assert.equal(issued.body.skipped[0].reason, "GUEST_CANCELLED");

  const guestLinkPath = String(issued.body.invitations[0].guestLinkPath);
  assert.match(guestLinkPath, /^\/guest\?token=gst_[A-Za-z0-9_-]{43}$/);
  const token = new URL(guestLinkPath, "https://shaadise.example").searchParams.get("token");
  assert.ok(token);
  const hash = createHash("sha256").update(token!, "utf8").digest("hex");
  const lookupRecord = records.get(key(`LOOKUP#${hash}`, "RECORD"));
  assert.ok(lookupRecord);
  assert.equal(lookupRecord.entityType, "GUEST_LOOKUP_TOKEN");
  assert.equal(lookupRecord.data?.guestId, GUEST_A);
  assert.equal("token" in (lookupRecord.data ?? {}), false);
  assert.equal("lookupToken" in (lookupRecord.data ?? {}), false);
  assert.equal(lookupRecord.expiresAt, Math.floor(Date.parse(issued.body.expiresAt) / 1000));

  const pointer = records.get(key(`EVENT#${EVENT_ID}`, `GUEST_LOOKUP#${GUEST_A}`));
  assert.ok(pointer);
  assert.equal(pointer.data?.tokenHash, hash);
  assert.equal(JSON.stringify(pointer).includes(token!), false);

  const listed = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "GET");
  assert.equal(listed.response.status, 200);
  assert.equal(listed.body.invitations[0].status, "active");
  assert.equal("guestLinkPath" in listed.body.invitations[0], false);
  assert.equal("tokenHash" in listed.body.invitations[0], false);
});

test("reissuing an invitation rotates the token and the old secret no longer matches its guest pointer", async () => {
  const { app, records } = setup();
  const first = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST");
  const firstPath = first.body.invitations[0].guestLinkPath as string;
  const firstToken = new URL(firstPath, "https://shaadise.example").searchParams.get("token")!;
  const firstHash = createHash("sha256").update(firstToken).digest("hex");

  const skipped = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST");
  assert.equal(skipped.body.issuedCount, 0);
  assert.equal(skipped.body.skipped[0].reason, "ALREADY_ISSUED");

  const reissued = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST", { reissue: true });
  assert.equal(reissued.body.issuedCount, 1);
  const secondToken = new URL(reissued.body.invitations[0].guestLinkPath, "https://shaadise.example").searchParams.get("token")!;
  const secondHash = createHash("sha256").update(secondToken).digest("hex");
  assert.notEqual(firstHash, secondHash);
  const current = records.get(key(`EVENT#${EVENT_ID}`, `GUEST_LOOKUP#${GUEST_A}`));
  assert.equal(current?.data?.tokenHash, secondHash);
  assert.ok(records.has(key(`LOOKUP#${firstHash}`, "RECORD")));
});

test("owner can revoke a guest invitation and coordinator cannot issue or revoke one", async () => {
  const { app, records } = setup();
  const issued = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST");
  assert.equal(issued.response.status, 201);
  const revoked = await requestJson(app, `/events/${EVENT_ID}/guests/${GUEST_A}/guest-invitation`, "DELETE");
  assert.equal(revoked.response.status, 200);
  assert.equal(revoked.body.status, "revoked");
  assert.equal(records.get(key(`EVENT#${EVENT_ID}`, `GUEST_LOOKUP#${GUEST_A}`))?.data?.status, "revoked");

  const deniedIssue = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST", undefined, coordinatorEnv);
  assert.equal(deniedIssue.response.status, 404);
  const deniedRevoke = await requestJson(app, `/events/${EVENT_ID}/guests/${GUEST_A}/guest-invitation`, "DELETE", undefined, coordinatorEnv);
  assert.equal(deniedRevoke.response.status, 404);
});

test("table-companion visibility defaults off and is owner-controlled with versioned writes", async () => {
  const { app, records } = setup();
  const before = await requestJson(app, `/events/${EVENT_ID}/guest-lookup/settings`, "GET");
  assert.equal(before.response.status, 200);
  assert.equal(before.body.settings.showTableCompanions, false);
  assert.equal(before.body.settings.version, 0);

  const changed = await requestJson(app, `/events/${EVENT_ID}/guest-lookup/settings`, "PUT", { showTableCompanions: true });
  assert.equal(changed.response.status, 200);
  assert.equal(changed.body.settings.showTableCompanions, true);
  assert.equal(changed.body.settings.version, 1);
  assert.equal(records.get(key(`EVENT#${EVENT_ID}`, "GUEST_LOOKUP#SETTINGS"))?.data?.showTableCompanions, true);
});

test("malformed bulk requests are rejected and archived events cannot issue invitations", async () => {
  const { app, records } = setup();
  const bad = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST", { guestIds: [GUEST_A, GUEST_A] });
  assert.equal(bad.response.status, 400);
  records.get(key(`EVENT#${EVENT_ID}`, "META"))!.status = "archived";
  const archived = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST");
  assert.equal(archived.response.status, 409);
});
