# ShaadiSe — Demo Script

**Story:** import hundreds of guests → create a real venue → express seating preferences → generate an intelligent seating plan → make changes → publish → let guests find their seats.

## Before the demo

- **App:** https://main.d2vfurqsygpa77.amplifyapp.com (AWS Amplify Hosting, always AWS mode).
- **Sign-in:** the team's demo owner account in Cognito. The password is shared only inside the team; never show it on screen.
- **Demo event:** "Aarav & Ananya Wedding - Demo" (`c51663dd-9f03-4026-bb81-50fa8b8ab11d`). It is ready: 450 synthetic guests, the Royal Garden Banquet Hall venue (59 tables, 596 seats), 4 seating rules, published revision 1, 450 invitation links. Use **Switch event** to open it.
- **Second, empty event for the live part:** create it with **New event** a few minutes before presenting, so the live upload starts from nothing. The prepared event is the fallback if anything is slow.
- **Phone:** have a guest QR code ready to scan (Guest experience → Newly issued links → Show QR). Links are shown only right after they are issued; issue a fresh one for any guest with **Reissue** if needed.
- **Files:** `shaadise-synthetic-guests.csv` (Guests page → "Download sample CSV (450 synthetic guests)").
- **Window:** a normal desktop browser window, at least 1280 px wide. Close other tabs.
- **Backup:** the recorded video of this exact flow (see "Backup recording").

## Three-minute talk

| Time | Show | Say |
|---|---|---|
| 0:00–0:20 | Overview page | "Indian weddings have 400 to 500 guests. Seating is done in spreadsheets, and one change breaks family, elderly and VIP needs. ShaadiSe turns it into a plan you can edit, check and share." |
| 0:20–0:45 | Guests → upload the CSV | "450 synthetic guests. Every row is checked, and bad rows are shown with the reason. The file goes straight to a private S3 bucket; an S3 event runs our ingestion Lambda, which writes the guests to DynamoDB." |
| 0:45–1:05 | Venue → Side by side → 3D walkthrough | "This is the real hall: 59 tables and 596 seats. The 2D editor and the 3D view read the same venue model, and so does the optimizer." |
| 1:05–1:35 | Seating planner → AI box: "Keep the Singh families and the Khan families seated together." → Approve. Then quick rules: elderly near the entrance, VIP families near the stage | "You describe wishes in plain words. The AI only proposes rules; nothing changes until you approve. The AI is Groq, called from our Node Lambda, never from the browser." |
| 1:35–2:00 | Generate seating | "The API starts a Step Functions workflow. It snapshots the event to S3, runs our Python optimizer Lambda and validates the result before saving it as a draft in DynamoDB. 450 of 450 guests seated in about 3 seconds." |
| 2:00–2:20 | Move one guest to another table, lock them | "Planners stay in control. Every move and lock is saved to the draft on the API, and re-optimising keeps locked seats." |
| 2:20–2:40 | Guest experience → Submit for review → tick the warning box → Publish | "The API reviews the draft: capacity, missing guests, rules. Warnings must be acknowledged. A published revision never changes; edits create a new draft and you can roll back." |
| 2:40–3:00 | Scan the QR with a phone | "Each guest gets a private link. No app, no account: the guest sees only their name, table, seat and directions. No diet, accessibility or notes. Revoke a link and it stops working." |

If time is short, skip the live upload and the 3D view, and open the prepared event instead.

## What AWS does (one line each)

- **Amplify Hosting:** serves the React web app over HTTPS.
- **Cognito:** owner sign-in; API Gateway checks the JWT on every protected route.
- **API Gateway HTTP API → Node.js Lambda (Hono):** every read and write; enforces who owns the event.
- **DynamoDB:** guests, venue, rules, drafts, revisions, invitations and export records.
- **S3:** CSV uploads, optimizer snapshots and PDF/CSV exports; private, encrypted, short-lived presigned URLs.
- **CSV ingestion Lambda:** triggered by the S3 upload; validates rows and stores guests.
- **Step Functions + Python optimizer Lambda:** runs the deterministic seating optimizer; it returns a proposal only and cannot write the database.
- **CloudWatch:** logs for the API, ingestion and optimizer.

## Evidence from the final rehearsal (20 Dec 2026, deployed site)

- CSV: 450/450 rows imported (`shaadise-csv-ingestion` log: `guest_import_completed`, 0 invalid). A 4-row broken file showed 3 row errors and imported nothing after Cancel.
- AI: Groq proposed 2 keep-together rules in about 1 s; both stayed pending until approved, then became active.
- Optimizer: Step Functions execution `4060015d-0596-4cb2-a2cd-72b112812134` SUCCEEDED in 2.8 s. 450/450 seated, 0 tables over capacity, 45 of 59 tables used. Saved as draft revision 1.
- Manual edit: one guest moved to Table 27 and locked; the API draft shows source `manual`, locked, version 3.
- Review: 0 errors, 5 warnings (keep-together groups larger than one table, two landmark distances, accessibility reminder). Published after acknowledgement.
- Guest link: opened without sign-in, showed the correct table and seat; response fields contain no diet, accessibility, notes, family or VIP data. Invalid and revoked links return 404.
- Exports: all five files stored in S3 and downloaded; both CSVs match the published plan exactly (450 rows); PDFs show "Published plan · revision 1".
- Venue: locked after seating exists; 2D and 3D load the saved venue after a reload.

## Be honest about

- The AI interpreter is **Groq**, not Amazon Bedrock as first planned (see `docs/DECISIONS.md`, 2026-12-20).
- Directions are a straight-line estimate on a simplified plan, not indoor navigation or an accessibility guarantee.
- All guest data is synthetic.
- Once seating exists, the venue is locked for that event; venue changes need a new event (demo decision, see `docs/DECISIONS.md`).

## Backup recording

Record the three-minute flow above on the deployed site (screen plus the phone scan). Label it "recorded on 20 Dec 2026 from the deployed app" if it is shown instead of the live demo.
