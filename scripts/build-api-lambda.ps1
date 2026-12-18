$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$apiRoot = Join-Path $repoRoot "apps/api"
$apiDist = Join-Path $apiRoot "dist"
$infraRoot = Join-Path $repoRoot "infrastructure/aws"
$stageRoot = Join-Path $infraRoot ".build/shaadise-api"
$zipRoot = Join-Path $infraRoot "dist"
$zipPath = Join-Path $zipRoot "shaadise-api.zip"

Push-Location $repoRoot
try {
    Write-Host "Building the Hono API..."
    npm run build --workspace @shaadise/api
    if ($LASTEXITCODE -ne 0) {
        throw "API TypeScript build failed."
    }

    foreach ($requiredFile in @("lambda.js", "app.js")) {
        if (-not (Test-Path (Join-Path $apiDist $requiredFile))) {
            throw "Missing API build output: $requiredFile"
        }
    }

    if (Test-Path $stageRoot) {
        Remove-Item $stageRoot -Recurse -Force
    }
    New-Item -ItemType Directory -Path $stageRoot -Force | Out-Null

    Copy-Item (Join-Path $apiDist "*.js") $stageRoot
    $manifest = Get-Content (Join-Path $apiRoot "package.json") -Raw | ConvertFrom-Json

    $runtimeManifest = [ordered]@{
        name         = "shaadise-api-lambda"
        version      = $manifest.version
        private      = $true
        type         = "module"
        dependencies = $manifest.dependencies
    }

    $runtimeManifest |
        ConvertTo-Json -Depth 20 |
        Set-Content -Path (Join-Path $stageRoot "package.json") -Encoding UTF8

    Write-Host "Installing production-only Lambda dependencies..."
    npm install --prefix $stageRoot --omit=dev --no-audit --no-fund --ignore-scripts
    if ($LASTEXITCODE -ne 0) {
        throw "Installing Lambda runtime dependencies failed."
    }

    New-Item -ItemType Directory -Path $zipRoot -Force | Out-Null
    if (Test-Path $zipPath) {
        Remove-Item $zipPath -Force
    }

    Compress-Archive -Path (Join-Path $stageRoot "*") -DestinationPath $zipPath -CompressionLevel Optimal
    $zipInfo = Get-Item $zipPath
    $sha = (Get-FileHash $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()

    Write-Host "Lambda package created:"
    Write-Host "  $zipPath"
    Write-Host ("  Size: {0:N0} bytes" -f $zipInfo.Length)
    Write-Host "  SHA256: $sha"
}
finally {
    Pop-Location
}
