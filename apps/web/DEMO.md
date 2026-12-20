# ShaadiSe web demo

The demo runs on the deployed site: https://main.d2vfurqsygpa77.amplifyapp.com. The full walkthrough, the three-minute talk and the evidence from the final rehearsal are in [`docs/DEMO_SCRIPT.md`](../../docs/DEMO_SCRIPT.md).

## Deploying the web app

From the repository root, signed in to the ShaadiSe AWS account:

```bash
AWS_PROFILE=<profile> bash infrastructure/aws/deploy-web.sh
```

The script reads the API URL, Cognito IDs and Amplify app ID from Terraform outputs, builds with `VITE_AWS_ONLY=true` (the hosted site is always in AWS mode and never calls localhost), refuses to deploy a build that contains a localhost URL, and uploads it to Amplify.

## Local development

`npm run dev:all` still runs the local Node API and FastAPI optimizer behind the Vite `/api` proxy, with the Local/AWS switch on the dashboard. `VITE_AWS_ONLY` is unset locally.

## Behaviour to know in AWS mode

- **Venue lock:** once an event has a seating draft or a published plan, its venue cannot be edited or saved. Use **New event** to set up a different venue.
- **AI rules:** the AI box sends at most 60 guests per request, so requests stay inside the Groq free-tier token limit. Name families or groups ("the Singh families") so the right guests are included.
- **Guest links:** each link is shown once, right after it is issued. Revoked or unknown links show "We couldn't find your seat".
