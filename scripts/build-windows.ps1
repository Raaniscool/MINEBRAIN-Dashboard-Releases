$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is required. Install Node.js 22.12+ and reopen PowerShell." }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw "npm was not found. Reinstall Node.js with npm included." }

Write-Host "Installing Dashboard dependencies..."
npm install
if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }

Write-Host "Running Dashboard tests..."
npm test
if ($LASTEXITCODE -ne 0) { throw "Dashboard tests failed with exit code $LASTEXITCODE" }

Write-Host "Building Windows installer and portable executable..."
npm run dist:win
if ($LASTEXITCODE -ne 0) { throw "Windows packaging failed with exit code $LASTEXITCODE" }

Write-Host "Build complete. See the dist folder for the installer and portable executable."
