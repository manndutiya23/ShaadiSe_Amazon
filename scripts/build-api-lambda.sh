#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
API_ROOT="${REPO_ROOT}/apps/api"
API_DIST="${API_ROOT}/dist"
INFRA_ROOT="${REPO_ROOT}/infrastructure/aws"
STAGE_ROOT="${INFRA_ROOT}/.build/shaadise-api"
ZIP_ROOT="${INFRA_ROOT}/dist"
ZIP_PATH="${ZIP_ROOT}/shaadise-api.zip"

for command_name in npm node zip; do
  command -v "$command_name" >/dev/null 2>&1 || {
    printf 'ERROR: required command not found: %s\n' "$command_name" >&2
    exit 1
  }
done

cd "$REPO_ROOT"
echo "Building the Hono API..."
npm run build --workspace @shaadise/api

for required_file in lambda.js app.js; do
  [[ -f "${API_DIST}/${required_file}" ]] || {
    echo "Missing API build output: ${API_DIST}/${required_file}" >&2
    exit 1
  }
done

rm -rf "$STAGE_ROOT"
mkdir -p "$STAGE_ROOT" "$ZIP_ROOT"
cp -R "${API_DIST}/." "$STAGE_ROOT/"

# The production Lambda entry imports Hono, the AWS Lambda adapter and AWS SDK clients.
# Exclude the local server adapter and development dependencies.
node --input-type=module - "$API_ROOT/package.json" "$STAGE_ROOT/package.json" <<'NODE'
import fs from "node:fs";

const [sourcePath, targetPath] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
const runtimeManifest = {
  name: "shaadise-api-lambda",
  version: manifest.version,
  private: true,
  type: "module",
  // Package every production dependency used by the Lambda entrypoint.
  // Keep the local-only Node server adapter out of the deployment zip.
  dependencies: Object.fromEntries(
    Object.entries(manifest.dependencies).filter(([name]) => name !== "@hono/node-server")
  )
};
fs.writeFileSync(targetPath, JSON.stringify(runtimeManifest, null, 2) + "\n");
NODE

echo "Installing production-only Lambda dependencies..."
npm install --prefix "$STAGE_ROOT" --omit=dev --no-audit --no-fund --ignore-scripts

rm -f "$ZIP_PATH"
(
  cd "$STAGE_ROOT"
  zip -qr "$ZIP_PATH" .
)

ZIP_BYTES="$(wc -c < "$ZIP_PATH" | tr -d '[:space:]')"
if (( ZIP_BYTES > 50 * 1024 * 1024 )); then
  echo "Lambda ZIP exceeds the 50 MB direct-upload limit." >&2
  exit 1
fi

SHA256="$(sha256sum "$ZIP_PATH" | awk '{print $1}')"
printf 'Lambda package created:\n  %s\n  Size: %s bytes\n  SHA256: %s\n' "$ZIP_PATH" "$ZIP_BYTES" "$SHA256"
