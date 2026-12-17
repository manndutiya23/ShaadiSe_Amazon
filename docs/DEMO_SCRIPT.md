# ShaadiSe — Demo Script

## Story

A couple has hundreds of guests and a real venue. Spreadsheet seating becomes fragile when family relationships, accessibility, table capacity and layout interact. ShaadiSe makes the plan editable, explainable and usable by guests.

## Proposed walkthrough

1. Owner signs in through Cognito.
2. Upload synthetic guest CSV; show S3 → Lambda → DynamoDB import and row feedback.
3. Open a prepared venue template; edit in React Konva; switch to synchronized 3D.
4. Select seating preset and enter natural-language instruction.
5. Show Bedrock structured constraint preview; approve it.
6. Start optimization; show Step Functions stages and Python optimizer proposal.
7. Show seating result, capacity, family proximity, spatial placement and explanations.
8. Manually move/lock a guest or group; re-optimize and show lock preservation/changed assignments.
9. Publish; open guest lookup with QR/invitation code and show table/seat/directions.

Do not tour every screen if rushed. An actual end-to-end path is stronger than a rapid tour of incomplete features.

## Claim verification

- Was CSV truly uploaded to S3 and processed by Lambda?
- Was optimizer invoked via Step Functions?
- Was Bedrock called live or was this a labelled fixture?
- Does 3D read canonical venue model?
- Is publication a new immutable revision?
- Does guest lookup return permitted data only?
- Are any performance/impact claims measured?

Use backup recording/fallback only with explicit labels. Never present simulated behavior as live.
