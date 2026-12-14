# Nexus AI: update from source (dev channel).
# Launched by the "Update (dev)" button: the app closes, this script
# updates dependencies, rebuilds and starts the app again.
# NOTE: keep this file ASCII-only. Windows PowerShell 5.1 reads .ps1 files
# without a BOM as ANSI and non-ASCII text breaks parsing.
$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

try {
  $LogDir = Join-Path $Root 'logs'
  New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
  Start-Transcript -Path (Join-Path $LogDir 'update-dev.log') -Append | Out-Null
  Write-Host "Update log: $(Join-Path $LogDir 'update-dev.log')"
} catch {}

Write-Host ''
Write-Host '=== Nexus AI: update (dev) ===' -ForegroundColor Cyan
Write-Host "Project folder: $Root"
Write-Host ''

Write-Host '1) Waiting for the app to close and stopping leftover Electron processes of this project...'
Start-Sleep -Seconds 2
try {
  Get-CimInstance Win32_Process -Filter "Name='electron.exe'" |
    Where-Object { $_.CommandLine -like '*nexus-ai*' } |
    ForEach-Object {
      Write-Host "  stopping PID $($_.ProcessId)"
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
} catch { Write-Host "  (skip: $_)" }
Start-Sleep -Seconds 1

Write-Host ''
Write-Host '2) Updating sources...'
if (Test-Path (Join-Path $Root '.git')) {
  git pull --ff-only
  if ($LASTEXITCODE -ne 0) { Write-Host '  git pull failed - continuing with current files.' -ForegroundColor Yellow }
} else {
  Write-Host '  (no git repo - updating dependencies only)'
}

Write-Host ''
Write-Host '3) Installing dependencies (npm install)...'
npm install

Write-Host ''
Write-Host '4) Rebuilding (renderer + electron)...'
npm run build

Write-Host ''
Write-Host '5) Starting Nexus AI...' -ForegroundColor Green
Write-Host '    (close this window or press Ctrl+C here to stop the app)'
Write-Host ''
npm run dev

Write-Host ''
Write-Host 'Nexus AI stopped. This window can be closed.' -ForegroundColor Cyan
