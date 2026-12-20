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
const GUEST_C = "10000000-0000-4000-8000-000000000303";
const VENUE_ID = "30000000-0000-4000-8000-000000000301";
const TABLE_ID = "50000000-0000-4000-8000-000000000301";
const CHAIR_A = "60000000-0000-4000-8000-000000000301";
const CHAIR_C = "60000000-0000-4000-8000-000000000302";
const ENTRANCE_ID = "40000000-0000-4000-8000-000000000301";
const REVISION_ID = "90000000-0000-4000-8000-000000000301";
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
    id: EVENT_ID, ownerCognitoSub: OWNER_SUB, venueId: VENUE_ID,
    status: "active", name: "ShaadiSe Celebration",
  });
  records.set(key(`EVENT#${EVENT_ID}`, `MEMBER#${COORDINATOR_SUB}`), {
    PK: `EVENT#${EVENT_ID}`, SK: `MEMBER#${COORDINATOR_SUB}`, role: "coordinator",
  });
  for (const [id, fullName, status] of [
    [GUEST_A, "Aarav Sharma", "active"],
    [GUEST_B, "Meera Sharma", "cancelled"],
    [GUEST_C, "Dev Sharma", "active"],
  ]) {
    records.set(key(`EVENT#${EVENT_ID}`, `GUEST#${id}`), {
      PK: `EVENT#${EVENT_ID}`, SK: `GUEST#${id}`, entityType: "GUEST",
      data: {
        id, eventId: EVENT_ID, fullName, status,
        ...(id === GUEST_A ? {
          dietaryPreference: "jain",
          accessibility: { wheelchairAccess: true, notes: "Keep confidential" },
          notes: "Private organizer note",
          familyGroupId: "family-private",
        } : {}),
      },
    });
  }
  const app = createApp((api) => registerAwsGuestLookupRoutes(api, deps));
  return { app, records };
}


function seedPublished(records: Map<string, Stored>) {
  const PK = `EVENT#${EVENT_ID}`;
  records.set(key(PK, "SEATING#STATE"), {
    PK, SK: "SEATING#STATE", entityType: "SEATING_STATE",
    data: {
      eventId: EVENT_ID,
      activeDraftRevisionId: null,
      activeDraftRevisionKey: null,
      currentPublishedRevisionId: REVISION_ID,
      currentPublishedRevisionKey: `REVISION#000001#${REVISION_ID}`,
      nextRevisionNumber: 2,
      version: 2,
      updatedAt: "2026-12-20T10:00:00.000Z",
    },
  });
  records.set(key(PK, `REVISION#000001#${REVISION_ID}`), {
    PK, SK: `REVISION#000001#${REVISION_ID}`, entityType: "PLAN_REVISION",
    data: {
      id: REVISION_ID, eventId: EVENT_ID, revisionNumber: 1, status: "published", venueGeometryVersion: 1,
      publishedAt: "2026-12-20T09:00:00.000Z", assignmentCount: 2,
    },
  });
  records.set(key(PK, `ASSIGNMENT#${REVISION_ID}#${GUEST_A}`), {
    PK, SK: `ASSIGNMENT#${REVISION_ID}#${GUEST_A}`, entityType: "SEATING_ASSIGNMENT",
    data: { guestId: GUEST_A, tableId: TABLE_ID, chairId: CHAIR_A, locked: false, source: "manual" },
  });
  records.set(key(PK, `ASSIGNMENT#${REVISION_ID}#${GUEST_C}`), {
    PK, SK: `ASSIGNMENT#${REVISION_ID}#${GUEST_C}`, entityType: "SEATING_ASSIGNMENT",
    data: { guestId: GUEST_C, tableId: TABLE_ID, chairId: CHAIR_C, locked: false, source: "manual" },
  });
  records.set(key(PK, `VENUE#${VENUE_ID}`), {
    PK, SK: `VENUE#${VENUE_ID}`, entityType: "VENUE",
    data: {
      id: VENUE_ID, eventId: EVENT_ID, name: "Grand Hall", geometryVersion: 1,
      dimensions: { width: 30, height: 20, unit: "meters" },
      objects: [{
        id: ENTRANCE_ID, type: "entrance", label: "Main Entrance",
        position: { x: 0, y: 10 }, dimensions: { width: 2, height: 1 }, rotationDegrees: 0,
      }],
      tables: [{
        id: TABLE_ID, label: "Table 1", shape: "round",
        position: { x: 10, y: 10 }, dimensions: { width: 2, height: 2 },
        rotationDegrees: 0, capacity: 4, locked: false,
        chairs: [
          { id: CHAIR_A, position: { x: 10, y: 9 }, locked: false },
          { id: CHAIR_C, position: { x: 10, y: 11 }, locked: false },
        ],
      }],
    },
  });
}

async function issuedToken(app: ReturnType<typeof createApp>, guestId = GUEST_A): Promise<string> {
  const issued = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST", { guestIds: [guestId] });
  assert.equal(issued.response.status, 201);
  const path = String(issued.body.invitations[0].guestLinkPath);
  return invitationToken(path);
}



function invitationToken(path: string): string {
  const hash = new URL(path, "https://shaadise.example").hash;
  const queryStart = hash.indexOf("?");
  assert.ok(queryStart >= 0, "invitation links carry their token in the SPA hash query");
  const token = new URLSearchParams(hash.slice(queryStart + 1)).get("token");
  assert.ok(token);
  return token;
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
  const issued = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST", { guestIds: [GUEST_A, GUEST_B] });
  assert.equal(issued.response.status, 201);
  assert.equal(issued.body.issuedCount, 1);
  assert.equal(issued.body.skippedCount, 1);
  assert.equal(issued.body.invitations[0].guestId, GUEST_A);
  assert.equal(issued.body.skipped[0].reason, "GUEST_CANCELLED");

  const guestLinkPath = String(issued.body.invitations[0].guestLinkPath);
  assert.match(guestLinkPath, /^\/#\/find\?token=gst_[A-Za-z0-9_-]{43}$/);
  const token = invitationToken(guestLinkPath);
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
  seedPublished(records);
  const first = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST", { guestIds: [GUEST_A] });
  const firstPath = first.body.invitations[0].guestLinkPath as string;
  const firstToken = invitationToken(firstPath);
  const firstHash = createHash("sha256").update(firstToken).digest("hex");

  const skipped = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST", { guestIds: [GUEST_A] });
  assert.equal(skipped.body.issuedCount, 0);
  assert.equal(skipped.body.skipped[0].reason, "ALREADY_ISSUED");

  const reissued = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST", { guestIds: [GUEST_A], reissue: true });
  assert.equal(reissued.body.issuedCount, 1);
  const secondToken = invitationToken(reissued.body.invitations[0].guestLinkPath);
  const secondHash = createHash("sha256").update(secondToken).digest("hex");
  assert.notEqual(firstHash, secondHash);
  const current = records.get(key(`EVENT#${EVENT_ID}`, `GUEST_LOOKUP#${GUEST_A}`));
  assert.equal(current?.data?.tokenHash, secondHash);
  const oldLookup = await requestJson(app, "/guest-lookup", "POST", { lookupToken: firstToken }, {});
  const newLookup = await requestJson(app, "/guest-lookup", "POST", { lookupToken: secondToken }, {});
  assert.equal(oldLookup.response.status, 404);
  assert.equal(newLookup.response.status, 200);
  assert.ok(records.has(key(`LOOKUP#${firstHash}`, "RECORD")));
});

test("owner can revoke a guest invitation and coordinator cannot issue or revoke one", async () => {
  const { app, records } = setup();
  const issued = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST", {});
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


test("public guest lookup returns only the current published seat and a simplified venue map", async () => {
  const { app, records } = setup();
  seedPublished(records);
  const token = await issuedToken(app);
  const lookup = await requestJson(app, "/guest-lookup", "POST", { lookupToken: token }, {});
  assert.equal(lookup.response.status, 200);
  assert.equal(lookup.body.guest.name, "Aarav Sharma");
  assert.deepEqual(lookup.body.assignment, { tableLabel: "Table 1", seatNumber: 1 });
  assert.equal(lookup.body.venueMap.venueName, "Grand Hall");
  assert.deepEqual(lookup.body.venueMap.destination, { tableIndex: 0, seatIndex: 0 });
  assert.equal(lookup.body.venueMap.tables.length, 1);
  assert.equal(lookup.body.venueMap.tables[0].label, "Table 1");
  assert.equal(lookup.body.venueMap.tables[0].chairs.length, 2);
  assert.equal(lookup.body.venueMap.objects[0].label, "Main Entrance");
  assert.equal(JSON.stringify(lookup.body).includes(TABLE_ID), false);
  assert.equal(JSON.stringify(lookup.body).includes(CHAIR_A), false);
  assert.equal(lookup.body.directions.nearestEntrance, "Main Entrance");
  assert.equal(lookup.body.directions.approximateStraightLineDistanceMeters, 10);
  assert.match(lookup.body.directions.note, /not an indoor walking route/);
  assert.equal(lookup.response.headers.get("cache-control"), "no-store");
  assert.equal(lookup.response.headers.get("referrer-policy"), "no-referrer");
  const serialized = JSON.stringify(lookup.body);
  assert.equal(serialized.includes(GUEST_A), false);
  assert.equal(serialized.includes(CHAIR_A), false);
  assert.equal(serialized.includes("jain"), false);
  assert.equal(serialized.includes("wheelchair"), false);
  assert.equal(serialized.includes("Private organizer note"), false);
  assert.equal("tableCompanions" in lookup.body, false);
});

test("table companions remain private until the owner enables visibility", async () => {
  const { app, records } = setup();
  seedPublished(records);
  const token = await issuedToken(app);
  const hidden = await requestJson(app, "/guest-lookup", "POST", { lookupToken: token }, {});
  assert.equal("tableCompanions" in hidden.body, false);

  const settings = await requestJson(app, `/events/${EVENT_ID}/guest-lookup/settings`, "PUT", {
    showTableCompanions: true,
  });
  assert.equal(settings.response.status, 200);
  const visible = await requestJson(app, "/guest-lookup", "POST", { lookupToken: token }, {});
  assert.equal(visible.response.status, 200);
  assert.deepEqual(visible.body.tableCompanions, [{ name: "Dev Sharma", seatNumber: 2 }]);
});

test("guest lookup reads only the currently published revision, never the active draft", async () => {
  const { app, records } = setup();
  seedPublished(records);
  const token = await issuedToken(app);
  records.set(key(`EVENT#${EVENT_ID}`, "SEATING#STATE"), {
    PK: `EVENT#${EVENT_ID}`, SK: "SEATING#STATE", entityType: "SEATING_STATE",
    data: {
      eventId: EVENT_ID,
      activeDraftRevisionId: "90000000-0000-4000-8000-000000000302",
      activeDraftRevisionKey: "REVISION#000002#90000000-0000-4000-8000-000000000302",
      currentPublishedRevisionId: REVISION_ID,
      currentPublishedRevisionKey: `REVISION#000001#${REVISION_ID}`,
      nextRevisionNumber: 3, version: 3, updatedAt: "2026-12-20T10:01:00.000Z",
    },
  });
  records.set(key(`EVENT#${EVENT_ID}`, `ASSIGNMENT#DRAFT#90000000-0000-4000-8000-000000000302#${GUEST_A}`), {
    PK: `EVENT#${EVENT_ID}`, SK: `ASSIGNMENT#DRAFT#90000000-0000-4000-8000-000000000302#${GUEST_A}`,
    entityType: "SEATING_ASSIGNMENT",
    data: { guestId: GUEST_A, tableId: "50000000-0000-4000-8000-000000000302", locked: false, source: "manual" },
  });
  const lookup = await requestJson(app, "/guest-lookup", "POST", { lookupToken: token }, {});
  assert.equal(lookup.response.status, 200);
  assert.equal(lookup.body.assignment.tableLabel, "Table 1");
});

test("invalid, revoked, expired and unpublished invitation lookups fail with the same generic response", async () => {
  const { app, records } = setup();
  const invalid = await requestJson(app, "/guest-lookup", "POST", { lookupToken: "gst_invalid" }, {});
  assert.equal(invalid.response.status, 404);
  const generic = invalid.body.error.message;

  seedPublished(records);
  const token = await issuedToken(app);
  const revoked = await requestJson(app, `/events/${EVENT_ID}/guests/${GUEST_A}/guest-invitation`, "DELETE");
  assert.equal(revoked.response.status, 200);
  const revokedLookup = await requestJson(app, "/guest-lookup", "POST", { lookupToken: token }, {});
  assert.equal(revokedLookup.response.status, 404);
  assert.equal(revokedLookup.body.error.message, generic);

  const token2 = await issuedToken(app);
  const hash = createHash("sha256").update(token2).digest("hex");
  const tokenRecord = records.get(key(`LOOKUP#${hash}`, "RECORD"))!;
  const expiredAt = Math.floor(Date.parse("2026-12-19T00:00:00.000Z") / 1000);
  tokenRecord.expiresAt = expiredAt;
  tokenRecord.data!.expiresAt = expiredAt;
  records.set(key(`LOOKUP#${hash}`, "RECORD"), tokenRecord);
  const pointer = records.get(key(`EVENT#${EVENT_ID}`, `GUEST_LOOKUP#${GUEST_A}`))!;
  pointer.data!.expiresAt = expiredAt;
  records.set(key(`EVENT#${EVENT_ID}`, `GUEST_LOOKUP#${GUEST_A}`), pointer);
  const expiredLookup = await requestJson(app, "/guest-lookup", "POST", { lookupToken: token2 }, {});
  assert.equal(expiredLookup.response.status, 404);
  assert.equal(expiredLookup.body.error.message, generic);

  const noPlan = setup();
  const token3 = await issuedToken(noPlan.app);
  const noPlanLookup = await requestJson(noPlan.app, "/guest-lookup", "POST", { lookupToken: token3 }, {});
  assert.equal(noPlanLookup.response.status, 404);
  assert.equal(noPlanLookup.body.error.message, generic);
});


test("a venue geometry change after publication fails closed rather than showing stale directions", async () => {
  const { app, records } = setup();
  seedPublished(records);
  const token = await issuedToken(app);
  const venueKey = key(`EVENT#${EVENT_ID}`, `VENUE#${VENUE_ID}`);
  const venueItem = records.get(venueKey)!;
  venueItem.data!.geometryVersion = 2;
  records.set(venueKey, venueItem);

  const lookup = await requestJson(app, "/guest-lookup", "POST", { lookupToken: token }, {});
  assert.equal(lookup.response.status, 404);
  assert.equal(lookup.body.error.code, "GUEST_LOOKUP_NOT_FOUND");
});

test("cancelled guests and missing published assignments cannot resolve an invitation", async () => {
  const cancelled = setup();
  seedPublished(cancelled.records);
  const token = await issuedToken(cancelled.app);
  const guest = cancelled.records.get(key(`EVENT#${EVENT_ID}`, `GUEST#${GUEST_A}`))!;
  guest.data!.status = "cancelled";
  cancelled.records.set(key(`EVENT#${EVENT_ID}`, `GUEST#${GUEST_A}`), guest);
  const cancelledLookup = await requestJson(cancelled.app, "/guest-lookup", "POST", { lookupToken: token }, {});
  assert.equal(cancelledLookup.response.status, 404);

  const missing = setup();
  seedPublished(missing.records);
  const token2 = await issuedToken(missing.app);
  missing.records.delete(key(`EVENT#${EVENT_ID}`, `ASSIGNMENT#${REVISION_ID}#${GUEST_A}`));
  const missingLookup = await requestJson(missing.app, "/guest-lookup", "POST", { lookupToken: token2 }, {});
  assert.equal(missingLookup.response.status, 404);
});

test("malformed bulk requests are rejected and archived events cannot issue invitations", async () => {
  const { app, records } = setup();
  const bad = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST", { guestIds: [GUEST_A, GUEST_A] });
  assert.equal(bad.response.status, 400);
  records.get(key(`EVENT#${EVENT_ID}`, "META"))!.status = "archived";
  const archived = await requestJson(app, `/events/${EVENT_ID}/guest-invitations`, "POST");
  assert.equal(archived.response.status, 409);
});
