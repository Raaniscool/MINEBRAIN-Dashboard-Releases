$ErrorActionPreference = "Stop"
$project = Split-Path -Parent $PSScriptRoot | Split-Path -Parent
$bodyPath = Join-Path $project "src\body_agent.js"
$telemetrySource = Join-Path $PSScriptRoot "dashboard_telemetry.js"
$telemetryTarget = Join-Path $project "src\dashboard_telemetry.js"

if (-not (Test-Path $bodyPath)) { throw "body_agent.js not found: $bodyPath" }
if (-not (Test-Path $telemetrySource)) { throw "Telemetry module not found: $telemetrySource" }

$content = [System.IO.File]::ReadAllText($bodyPath)
if ($content.Contains('require("./dashboard_telemetry")')) {
    Write-Host "Dashboard telemetry hook is already installed."
    exit 0
}

$importLine = 'const dashboardTelemetry = require("./dashboard_telemetry");'
$useStrict = '"use strict";'
if (-not $content.Contains($useStrict)) { throw 'Could not find the expected "use strict" header.' }

$recordMarker = '  console.log("[MINEBRAIN EVENT]", eventType, details);'
if (-not $content.Contains($recordMarker)) { throw "Could not find the recordEvent log marker in $bodyPath. No changes made." }

$backup = "$bodyPath.pre_dashboard_v2"
Copy-Item -LiteralPath $bodyPath -Destination $backup -Force
if (Test-Path $telemetryTarget) {
    $telemetryBackup = "$telemetryTarget.pre_dashboard_v2"
    Copy-Item -LiteralPath $telemetryTarget -Destination $telemetryBackup -Force
}
Copy-Item -LiteralPath $telemetrySource -Destination $telemetryTarget -Force
$content = $content.Replace($useStrict, $useStrict + "`r`n`r`n" + $importLine)
$content = $content.Replace($recordMarker, $recordMarker + "`r`n  dashboardTelemetry.emit(event);")
[System.IO.File]::WriteAllText($bodyPath, $content, [System.Text.UTF8Encoding]::new($false))

Write-Host "Dashboard telemetry installed."
Write-Host "Backup: $backup"
Write-Host "Next: node --check .\src\body_agent.js"
