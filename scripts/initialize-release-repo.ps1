$ErrorActionPreference = "Stop"
$Source = $PSScriptRoot | Split-Path -Parent
$Package = Get-Content (Join-Path $Source "package.json") -Raw | ConvertFrom-Json
$Version = [string]$Package.version
$Tag = "v$Version"
$RepoUrl = "https://github.com/Raaniscool/MINEBRAIN-Dashboard-Releases.git"
$Destination = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "MINEBRAIN-Dashboard-Releases"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw "Git was not found. Install Git for Windows, reopen PowerShell, and run this script again."
}

if (Test-Path $Destination) {
    $entries = @(Get-ChildItem -Force $Destination -ErrorAction SilentlyContinue)
    if ($entries.Count -gt 0) {
        throw "Destination already exists and is not empty: $Destination`nMove or rename that folder, then run this script again. Nothing was overwritten."
    }
}

Write-Host "Cloning the public dashboard release repository..."
git clone $RepoUrl $Destination
if ($LASTEXITCODE -ne 0) { throw "git clone failed. Confirm GitHub authentication and repository access." }

Write-Host "Copying dashboard source only (no Minecraft worlds or private AI project files)..."
Get-ChildItem -Force $Source | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $Destination -Recurse -Force
}

Write-Host "Creating the initial source commit..."
git -C $Destination add .
if ($LASTEXITCODE -ne 0) { throw "git add failed." }
git -C $Destination commit -m "Initial MINEBRAIN Dashboard source $Version"
if ($LASTEXITCODE -ne 0) { throw "git commit failed. Configure git user.name/user.email if Git requested an identity." }
git -C $Destination push -u origin main
if ($LASTEXITCODE -ne 0) { throw "git push failed. Check that the repository is empty and GitHub authentication is working." }

Write-Host "Creating release tag $Tag..."
git -C $Destination tag $Tag
if ($LASTEXITCODE -ne 0) { throw "Could not create tag $Tag." }
git -C $Destination push origin $Tag
if ($LASTEXITCODE -ne 0) { throw "Could not push tag $Tag." }

Write-Host ""
Write-Host "Initial source and tag pushed successfully." -ForegroundColor Green
Write-Host "GitHub Actions will now build and publish the Windows NSIS installer."
Write-Host "Watch: https://github.com/Raaniscool/MINEBRAIN-Dashboard-Releases/actions"
Write-Host "When the v$Version release is published, download its Setup.exe once to switch from the portable build."
