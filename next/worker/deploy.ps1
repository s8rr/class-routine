# Deploys the routine-tracker Worker and wires it into ../tracker.js
# Run from the worker folder:
#   powershell -ExecutionPolicy Bypass -File .\deploy.ps1

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$env:NO_COLOR = '1'

function Assert-LastExit([string]$What) {
    if ($LASTEXITCODE -ne 0) {
        throw "$What failed (exit code $LASTEXITCODE)."
    }
}

function Write-Step([string]$Text) {
    Write-Host ""
    Write-Host "==> $Text" -ForegroundColor Cyan
}

Write-Step "Checking Wrangler"
& npx.cmd --yes wrangler@latest --version
Assert-LastExit "wrangler --version"

Write-Step "Logging in to Cloudflare (a browser window may open)"
& npx.cmd --yes wrangler@latest login
Assert-LastExit "wrangler login"

Write-Step "Finding or creating the D1 database"
$tomlPath = Join-Path $PWD 'wrangler.toml'
$toml = [System.IO.File]::ReadAllText($tomlPath)

$dbId = $null
$existingMatch = [regex]::Match($toml, 'database_id\s*=\s*"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})"')
if ($existingMatch.Success) {
    $dbId = $existingMatch.Groups[1].Value
    Write-Host "Using database_id already in wrangler.toml: $dbId"
}

if (-not $dbId) {
    $listRaw = (& npx.cmd --yes wrangler@latest d1 list --json 2>$null | Out-String)
    $dbs = @()
    try {
        if ($listRaw.Trim()) { $dbs = $listRaw | ConvertFrom-Json }
    } catch {
        $dbs = @()
    }

    $existing = $dbs | Where-Object { $_.name -eq 'routine-analytics' } | Select-Object -First 1
    if ($existing -and $existing.uuid) {
        $dbId = $existing.uuid
        Write-Host "Found existing database: $dbId"
    }

    if (-not $dbId) {
        # Older Wrangler versions may not support `d1 list --json`.
        $infoRaw = (& npx.cmd --yes wrangler@latest d1 info routine-analytics --json 2>$null | Out-String)
        $infoMatch = [regex]::Match($infoRaw, '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})')
        if ($infoMatch.Success) {
            $dbId = $infoMatch.Groups[1].Value
            Write-Host "Found existing database: $dbId"
        }
    }

    if (-not $dbId) {
        Write-Host "Creating database 'routine-analytics'..."
        $createRaw = (& npx.cmd --yes wrangler@latest d1 create routine-analytics 2>&1 | Out-String)
        Write-Host $createRaw
        Assert-LastExit "wrangler d1 create"

        $created = [regex]::Match($createRaw, '"database_id"\s*:\s*"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})"')
        if (-not $created.Success) {
            $created = [regex]::Match($createRaw, '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})')
        }
        if ($created.Success) { $dbId = $created.Groups[1].Value }
    }
}

if (-not $dbId) {
    throw "Could not determine the D1 database id. Run 'npx.cmd wrangler d1 create routine-analytics' manually, paste the id into wrangler.toml, then run this script again."
}

$toml = $toml -replace 'REPLACE_WITH_D1_DATABASE_ID', $dbId
[System.IO.File]::WriteAllText($tomlPath, $toml, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "wrangler.toml now uses database: $dbId"

Write-Step "Creating the visits table"
& npx.cmd --yes wrangler@latest d1 execute routine-analytics --remote --file=schema.sql --yes
Assert-LastExit "wrangler d1 execute"

Write-Step "Discord webhook"
Write-Host "Discord: channel > Edit Channel > Integrations > Webhooks > New Webhook > Copy URL"
$webhook = Read-Host "Paste the Discord webhook URL"
if (-not $webhook.Trim()) { throw "A Discord webhook URL is required." }
$webhook.Trim() | & npx.cmd --yes wrangler@latest secret put DISCORD_WEBHOOK
Assert-LastExit "wrangler secret put DISCORD_WEBHOOK"

Write-Step "Generating a test key"
$keyBytes = New-Object byte[] 18
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($keyBytes)
$testKey = [Convert]::ToBase64String($keyBytes).Replace('+', '-').Replace('/', '_').TrimEnd('=')
$testKey | & npx.cmd --yes wrangler@latest secret put TEST_KEY
Assert-LastExit "wrangler secret put TEST_KEY"

Write-Step "Deploying the Worker"
$deployRaw = (& npx.cmd --yes wrangler@latest deploy 2>&1 | Out-String)
Write-Host $deployRaw
Assert-LastExit "wrangler deploy"

$urlMatch = [regex]::Match($deployRaw, 'https://[A-Za-z0-9.-]+\.workers\.dev')
if (-not $urlMatch.Success) {
    throw "Deploy finished but no workers.dev URL was found in the output. Copy the URL from the output above and set ENDPOINT in ../tracker.js manually."
}

$workerUrl = $urlMatch.Value.TrimEnd('/')
$endpoint = "$workerUrl/track"

Write-Step "Pointing tracker.js at the Worker"
$trackerPath = Join-Path (Split-Path $PSScriptRoot -Parent) 'tracker.js'
$tracker = [System.IO.File]::ReadAllText($trackerPath)
$tracker = $tracker -replace 'var ENDPOINT = "";', ('var ENDPOINT = "' + $endpoint + '";')
[System.IO.File]::WriteAllText($trackerPath, $tracker, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "Done." -ForegroundColor Green
Write-Host "Worker:   $workerUrl"
Write-Host "Endpoint: $endpoint"
Write-Host "Test key: $testKey"
Write-Host ""
Write-Host "Send a test visit:"
Write-Host "  curl.exe -X POST `"$endpoint`" -H `"Content-Type: text/plain`" -d '{\"path\":\"/test\"}'"
Write-Host ""
Write-Host "Force a digest now:"
Write-Host "  curl.exe `"$workerUrl/digest-now?key=$testKey`""
Write-Host ""
Write-Host "Then publish the tracker:"
Write-Host "  cd .."
Write-Host "  git add tracker.js worker/wrangler.toml"
Write-Host "  git commit -m `"Enable visitor analytics`""
Write-Host "  git push origin next"
