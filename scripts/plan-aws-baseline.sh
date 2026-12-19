#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
INFRA_ROOT="${REPO_ROOT}/infrastructure/aws"
TFVARS="${INFRA_ROOT}/terraform.tfvars"
BACKEND_FILE="${INFRA_ROOT}/backend.tf"
PLAN_FILE="${INFRA_ROOT}/shaadise.tfplan"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

for command_name in aws terraform npm node zip; do
  command -v "$command_name" >/dev/null 2>&1 || fail "Required command not found: ${command_name}"
done

[[ -n "${AWS_PROFILE:-}" ]] || fail "Set AWS_PROFILE to a dedicated non-root Terraform profile before running this script."
[[ -f "$TFVARS" ]] || fail "Missing ${TFVARS}. Copy terraform.tfvars.example and set the expected account ID."

EXPECTED_ACCOUNT_ID="$(sed -nE 's/^[[:space:]]*expected_aws_account_id[[:space:]]*=[[:space:]]*"([0-9]{12})"[[:space:]]*$/\1/p' "$TFVARS" | head -n 1)"
[[ "$EXPECTED_ACCOUNT_ID" =~ ^[0-9]{12}$ ]] || fail "terraform.tfvars must set expected_aws_account_id to a 12-digit account ID."

STATE_BUCKET="$(sed -nE 's/^[[:space:]]*bucket[[:space:]]*=[[:space:]]*"([^"]+)".*/\1/p' "$BACKEND_FILE" | head -n 1)"
BACKEND_ACCOUNT_ID="$(printf '%s' "$STATE_BUCKET" | sed -nE 's/^shaadise-tfstate-([0-9]{12})-ap-south-1$/\1/p')"
[[ -n "$BACKEND_ACCOUNT_ID" ]] || fail "Could not derive the account ID from the configured Terraform state bucket."
[[ "$EXPECTED_ACCOUNT_ID" == "$BACKEND_ACCOUNT_ID" ]] || fail "terraform.tfvars account ID (${EXPECTED_ACCOUNT_ID}) does not match the backend bucket account ID (${BACKEND_ACCOUNT_ID})."

printf 'Checking AWS identity with profile: %s\n' "$AWS_PROFILE"
CALLER_IDENTITY="$(aws sts get-caller-identity --output json)"
CALLER_ACCOUNT_ID="$(printf '%s' "$CALLER_IDENTITY" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).Account))')"
CALLER_ARN="$(printf '%s' "$CALLER_IDENTITY" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).Arn))')"

[[ "$CALLER_ACCOUNT_ID" == "$EXPECTED_ACCOUNT_ID" ]] || fail "AWS profile is using account ${CALLER_ACCOUNT_ID}; this stack is locked to ${EXPECTED_ACCOUNT_ID}."
case "$CALLER_ARN" in
  arn:aws:iam::*:root)
    if [[ "${ALLOW_ROOT_TERRAFORM:-0}" != "1" ]]; then
      fail "The selected profile resolves to the AWS root principal. For this time-boxed hackathon only, explicitly opt in with ALLOW_ROOT_TERRAFORM=1 after checking the account and plan."
    fi
    printf '\nWARNING: continuing with the AWS root principal because ALLOW_ROOT_TERRAFORM=1.\n'
    printf 'Keep the plan narrow and inspect every action before applying.\n'
    ;;
esac

printf 'AWS account: %s\nCaller ARN: %s\n' "$CALLER_ACCOUNT_ID" "$CALLER_ARN"

cd "$INFRA_ROOT"
terraform init -input=false

printf '\nChecking that existing protected resources are already tracked in remote state...\n'
STATE_LIST="$(terraform state list)"
PROTECTED_ADDRESSES=(
  "aws_s3_bucket.terraform_state"
  "aws_s3_bucket.application"
  "aws_iam_role.optimizer"
  "aws_iam_role_policy_attachment.optimizer_logging"
  "aws_cloudwatch_log_group.optimizer"
)
for address in "${PROTECTED_ADDRESSES[@]}"; do
  if ! grep -Fxq "$address" <<<"$STATE_LIST"; then
    fail "Protected resource ${address} is not tracked in Terraform state. Import/reconcile it before planning; do not attempt to recreate it."
  fi
done

printf '\nBuilding the Node API Lambda ZIP for Terraform...\n'
bash "${REPO_ROOT}/scripts/build-api-lambda.sh"

printf '\nChecking Terraform formatting and configuration...\n'
terraform fmt -check -recursive
terraform validate

rm -f "$PLAN_FILE"
printf '\nCreating a plan only (this script never applies infrastructure)...\n'
terraform plan -input=false -var-file="$TFVARS" -out="$PLAN_FILE"

printf '\nChecking that protected infrastructure will not be deleted or replaced...\n'
terraform show -json "$PLAN_FILE" | node --input-type=module -e '
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => { input += chunk; });
process.stdin.on("end", () => {
  const plan = JSON.parse(input);
  const protectedAddresses = new Set([
    "aws_s3_bucket.terraform_state",
    "aws_s3_bucket.application",
    "aws_iam_role.optimizer",
    "aws_iam_role_policy_attachment.optimizer_logging",
    "aws_cloudwatch_log_group.optimizer"
  ]);
  const unsafe = (plan.resource_changes ?? []).filter(resource => {
    if (!protectedAddresses.has(resource.address)) return false;
    return (resource.change?.actions ?? []).includes("delete");
  });
  if (unsafe.length) {
    for (const resource of unsafe) {
      process.stderr.write("Blocked destructive change: " + resource.address +
        " (" + (resource.change?.actions ?? []).join(",") + ")\\n");
    }
    process.exitCode = 1;
  }
});
' || fail "The plan attempts to delete or replace protected infrastructure. Do not apply it."

printf '\nFull saved plan:\n'
terraform show -no-color "$PLAN_FILE"
printf '\nPlan saved to: %s\n' "$PLAN_FILE"
printf 'No AWS resources have been changed. Review the plan before running terraform apply.\n'
