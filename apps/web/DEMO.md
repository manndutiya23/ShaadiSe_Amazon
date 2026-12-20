# ShaadiSe demo script (about 6 minutes)

Start `api`, `optimizer` and `web` locally. Use a fresh browser profile (or `http://127.0.0.1:5173` if `localhost` already has data). Sample file: the Guests page's "Download sample CSV" (450 synthetic guests).

1. **Overview**: the journey shows "Import guests" as next. The API connection card shows the Local API as reachable.
2. **Guests**: upload the CSV. Columns are matched and rows checked, then import 450 guests (117 families). Optionally add or edit one guest.
3. **Venue**: 60 × 42 m hall, 59 tables, 596 seats. Show the 2D plan, then Side by side, then the 3D walkthrough.
4. **Seating planner, rules**: add the quick rules (elderly near entrance, accessible route, VIP families near stage). Use the AI box only if the API has `GROQ_API_KEY` set (Groq, through Mann's `/ai/interpret-constraint` route). Type for example "Keep the Sharma and Kapoor families together, and seat elderly guests near the entrance", then approve the proposals. Without the key the screen shows "not configured": say so and skip it, and never show canned output.
5. **Generate seating**: 450/450 seated in about 2 s. Show stats, compromises and "Rule:" links.
6. **Manual edits**: drag a guest to another table, swap two guests, lock one. Re-optimise: the locked guest stays.
7. **Review and publish**: all checks green, then Submit for review, then Publish. Show the QR code and download the invitation codes.
8. **Guest lookup**: open the guest view. Enter a name and code from the CSV (any case, hyphens fine) to show the table, seat and route from the entrance. No diet, accessibility or notes are shown.
9. **Exports**: venue chart PDF, A–Z and table-wise lists.
10. **Revisions**: make one more move, publish revision 2, then "Roll back to this" on revision 1.

## Be honest about

- Guests, venue, rules, revisions, lookup and exports are stored **in this browser** (mock), not in DynamoDB.
- The local run uses Node and FastAPI. The AWS path (Cognito, API Gateway, Step Functions, optimizer Lambda) is wired in the app but has not been run signed-in from the web yet.
- The AI interpreter is Groq (an LLM), not Amazon Bedrock as the brief planned. It only proposes rules; the deterministic optimizer seats guests.
- The name and code lookup here is the browser demo. Secure QR invitations with one-time tokens go through the AWS API (Guest experience, invitations); that path needs the AWS sign-in.
- The QR link only opens on this computer until the web app is deployed.
- Directions are simplified, not indoor navigation.
