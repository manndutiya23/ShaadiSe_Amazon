# Event Context Contract

**Status:** Backend contract for final-sprint integration  
**Owner:** Mann — Node API, AWS and shared API contract  
**Consumers:** Frontend event context and every event-scoped feature store

## Purpose

AWS mode must resolve one authenticated event before loading event-scoped data. Guests, venue, constraints, optimization, seating drafts, revisions, team, invitations and exports must all use that same `eventId`. A browser-stored ID is only a selection preference; it is not proof of access.

## Server source of truth

After Cognito sign-in, call:

```http
GET /me/events
Authorization: Bearer <Cognito access token>
```

The authenticated API response has this shape:

```json
{
  "events": [
    {
      "eventId": "uuid",
      "name": "Wedding",
      "venueId": "uuid",
      "role": "owner"
    },
    {
      "eventId": "uuid",
      "name": "Wedding",
      "venueId": "uuid",
      "role": "coordinator"
    }
  ],
  "hasMembershipHistory": false
}
```

- `events` contains every owned event and every **active** coordinator event discoverable by the authenticated Cognito subject.
- `role` is either `owner` or `coordinator`. The API verifies owner entries against the authoritative event metadata and coordinator entries against the event membership record.
- Revoked coordinator memberships are not returned as active events.
- `hasMembershipHistory` means the user has ever had a coordinator membership for an event, including a revoked membership. It is **not** a general "has any event" flag and an owner event alone does not set it.
- The endpoint only lists events. Every event API continues to enforce authorization server-side; the client must not treat this response or localStorage as an authorization token.

## Client resolution rules

The shared AWS event context should resolve once, above all event-scoped providers/stores, and expose at least the selected `eventId`, `venueId` and `role`.

1. Fetch `GET /me/events` for the current signed-in identity before loading event-scoped resources.
2. A remembered event ID may be reused only when it appears in the current response. Clear a remembered selection that is absent; this covers sign-out, account switching and revoked access.
3. If there is one valid event, select it. If multiple valid events exist, keep a still-valid remembered selection; otherwise require an explicit event selection instead of silently choosing the wrong wedding.
4. If no active event is returned and `hasMembershipHistory` is true, do not silently create an owner event. Show an unavailable/revoked-coordinator state. A separate, explicit owner event-creation action is a different user intent and must not be triggered as a fallback for failed coordinator discovery.
5. If no event is returned and `hasMembershipHistory` is false, the signed-in user is eligible for the new-owner bootstrap path when they are actually entering the create/open-event flow. Do not create an event merely because an unrelated feature provider mounted.
6. Once selected, pass the same event context to guests, venue, constraints, optimizer, seating, revisions, team, invitations and exports. Feature providers must not independently call `ensureAwsEvent` or select their own event.
7. In AWS mode, do not load `DEMO_EVENT_ID` or mock-backed venue/guest data as a fallback. A loading/error/empty state is preferable to showing local data as if it were persisted.

## Owner event bootstrap

Create a new event only from an explicit owner bootstrap flow:

```http
PUT /events/{eventId}
Authorization: Bearer <Cognito access token>
Content-Type: application/json

{
  "name": "Wedding",
  "venueId": "uuid"
}
```

The caller supplies UUIDs and the event name; Node derives `ownerCognitoSub` from the verified Cognito JWT. A new event and its owner-discovery pointer are written atomically. Re-reading an existing event owned by the same subject and linked to the same venue is idempotent and backfills the discovery pointer for legacy records. The same event ID cannot be claimed by another subject or linked to a different venue.

## Permission boundary

- Owners can use owner-only operations such as coordinator management, invitation issuance/revocation and publication.
- Coordinators can use only the operations allowed by the API's coordinator membership checks.
- The client may hide unavailable controls based on `role`, but the Node API remains authoritative and must reject unauthorized requests.
- A coordinator with revoked access must not be converted into an owner by a client-side fallback or by generating a fresh event ID during automatic boot.

## Integration acceptance cases

| Identity state | `events` | `hasMembershipHistory` | Expected client behavior |
|---|---|---:|---|
| New signed-in user | Empty | `false` | Allow explicit owner event creation |
| Owner | One or more `owner` entries | `false` unless also a coordinator | Reuse valid selection or choose an owned event |
| Active coordinator | One or more `coordinator` entries | `true` | Reuse valid selection or choose an active coordinator event |
| Revoked coordinator only | Empty | `true` | Show revoked/unavailable state; do not auto-create |
| Owner who also coordinates | Both roles may appear | `true` | Reuse valid selection or ask which event to open |
| Stale localStorage event ID | ID absent from response | Either | Discard stale ID and resolve from server response |

## Ownership boundary

Mann owns the API, server-side authorization, this contract and AWS deployment. Laksh owns `apps/web/**` and the shared frontend event context/resolver. Coordinate any changes to this contract before changing the frontend event-selection behavior.
