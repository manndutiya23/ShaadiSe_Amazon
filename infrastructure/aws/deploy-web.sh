#!/usr/bin/env bash
# Build apps/web for AWS and deploy it to Amplify Hosting (manual deployment).
#
# Usage (from the repository root, signed in to the ShaadiSe AWS account):
#   AWS_PROFILE=<profile> bash infrastructure/aws/deploy-web.sh
#
# Reads the API URL, Cognito IDs and Amplify app ID from Terraform outputs.
# Every value compiled into the site is public configuration; no secret is used.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TF_DIR="$ROOT/infrastructure/aws"
TERRAFORM="${TERRAFORM:-terraform}"
REGION="${AWS_REGION:-ap-south-1}"
BRANCH="main"

out() { "$TERRAFORM" -chdir="$TF_DIR" output -raw "$1"; }

APP_ID="$(out web_amplify_app_id)"
export VITE_AWS_ONLY=true
export VITE_AWS_API_BASE_URL="$(out api_base_url)"
export VITE_COGNITO_REGION="$REGION"
export VITE_COGNITO_USER_POOL_ID="$(out cognito_user_pool_id)"
export VITE_COGNITO_CLIENT_ID="$(out cognito_user_pool_client_id)"

echo "Building apps/web for $VITE_AWS_API_BASE_URL"
(cd "$ROOT" && npm run build --workspace @shaadise/web)

# The hosted build must call API Gateway directly, never the local Vite proxy.
if grep -rq "localhost:5173" "$ROOT/apps/web/dist/assets"; then
  echo "Refusing to deploy: the build contains a localhost URL." >&2
  exit 1
fi

ZIP="$(mktemp -d)/shaadise-web.zip"
(cd "$ROOT/apps/web/dist" && python -c "
import os, sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk('.'):
        for name in files:
            path = os.path.join(root, name)
            z.write(path, os.path.relpath(path, '.').replace(os.sep, '/'))
" "$ZIP")

DEPLOYMENT="$(aws amplify create-deployment --region "$REGION" --app-id "$APP_ID" --branch-name "$BRANCH" --output json)"
JOB_ID="$(printf '%s' "$DEPLOYMENT" | python -c "import json, sys; print(json.load(sys.stdin)['jobId'])")"
UPLOAD_URL="$(printf '%s' "$DEPLOYMENT" | python -c "import json, sys; print(json.load(sys.stdin)['zipUploadUrl'])")"
curl -sf -T "$ZIP" "$UPLOAD_URL" -o /dev/null
aws amplify start-deployment --region "$REGION" --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" --output text >/dev/null

for _ in $(seq 1 30); do
  STATUS="$(aws amplify get-job --region "$REGION" --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" --query job.summary.status --output text)"
  case "$STATUS" in
    SUCCEED) echo "Deployed job $JOB_ID: $(out web_app_url)"; exit 0 ;;
    FAILED|CANCELLED) echo "Amplify job $JOB_ID $STATUS" >&2; exit 1 ;;
  esac
  sleep 5
done
echo "Amplify job $JOB_ID still running; check the Amplify console." >&2
exit 1
