$ErrorActionPreference = "Stop"

Write-Host "=== Frontend Health Check ===" -ForegroundColor Cyan

cd "$PSScriptRoot\..\frontend"

# 1. Check Build
if (-not (Test-Path ".next")) {
    Write-Host "Building Frontend..."
    npm run build
} else {
    Write-Host "Build exists. Skipping build (run 'npm run build' manually to refresh)."
}

# 2. Browser Tests
Write-Host "`nRunning Browser Smoke Tests..." -ForegroundColor Yellow
# Ensure browsers are installed
npx playwright install
npm run test:browsers
if ($LASTEXITCODE -eq 0) {
    Write-Host "Browser Tests PASSED" -ForegroundColor Green
} else {
    Write-Host "Browser Tests FAILED" -ForegroundColor Red
}

# 3. Lighthouse
Write-Host "`nRunning Lighthouse..." -ForegroundColor Yellow
npm run lighthouse
if ($LASTEXITCODE -eq 0) {
    Write-Host "Lighthouse Check PASSED" -ForegroundColor Green
} else {
    Write-Host "Lighthouse Check FAILED (Check report)" -ForegroundColor Red
}

Write-Host "`nDone."
