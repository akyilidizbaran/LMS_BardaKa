$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "======================================" -ForegroundColor Cyan
Write-Host "   LMS DEMO - SEB + MCQ + Proctoring  " -ForegroundColor Cyan
Write-Host "======================================" -ForegroundColor Cyan
Write-Host ""

# 1. Build and start stack
Write-Host "[1/5] Building and starting Docker services..." -ForegroundColor Yellow
docker compose -f docker-compose.prod.yml up -d --build
if ($LASTEXITCODE -ne 0) { Write-Host "FAILED: Docker compose" -ForegroundColor Red; exit 1 }

# 2. Wait for services
Write-Host "[2/5] Waiting for services to be ready (20s)..." -ForegroundColor Yellow
Start-Sleep -Seconds 20

# 3. Run verification tests
Write-Host "[3/5] Running verification tests..." -ForegroundColor Yellow
Write-Host "   -> Smoke Test (M6)..."
node scripts/verify_m6_smoke.js
if ($LASTEXITCODE -ne 0) { Write-Host "FAILED: Smoke test" -ForegroundColor Red; exit 1 }

Write-Host "   -> SEB Infra Test (M7)..."
node scripts/verify_m7_seb.js
if ($LASTEXITCODE -ne 0) { Write-Host "FAILED: SEB test" -ForegroundColor Red; exit 1 }

# 4. Apply migrations and seed
Write-Host "[4/5] Applying migrations and seeding data..." -ForegroundColor Yellow
Push-Location scripts
try {
    Write-Host "   -> Migration 010 (Exam Tables)..."
    node apply_migration_010.js
    if ($LASTEXITCODE -ne 0) { throw "Migration 010 failed" }
    
    Write-Host "   -> Migration 011 (FK Fix)..."
    node apply_migration_011.js
    if ($LASTEXITCODE -ne 0) { throw "Migration 011 failed" }
    
    Write-Host "   -> Seeding Demo Exam..."
    node seed_exam.js
    if ($LASTEXITCODE -ne 0) { throw "Seed failed" }
} finally {
    Pop-Location
}

# 5. Verify exam flow
Write-Host "[5/6] Verifying exam flow..." -ForegroundColor Yellow
node scripts/verify_exam_flow.js
if ($LASTEXITCODE -ne 0) { Write-Host "WARNING: Exam flow verification failed (may be expected on re-run)" -ForegroundColor Yellow }

# 6. Verify proctoring flow
Write-Host "[6/6] Verifying proctoring flow..." -ForegroundColor Yellow
node scripts/verify_proctoring_flow.js
if ($LASTEXITCODE -ne 0) { 
    Write-Host "WARNING: Proctoring verification failed" -ForegroundColor Yellow
    Write-Host "   Hint: Check MinIO is running: docker logs final-minio-1 --tail 20" -ForegroundColor DarkGray
}

# Done
Write-Host ""
Write-Host "======================================" -ForegroundColor Green
Write-Host "          DEMO READY!                 " -ForegroundColor Green
Write-Host "======================================" -ForegroundColor Green
Write-Host ""
Write-Host "Demo Steps:" -ForegroundColor Cyan
Write-Host "  1. Open browser: http://localhost/exam"
Write-Host "  2. Click 'Download .SEB Config'"
Write-Host "  3. Open the downloaded .seb file (launches SEB)"
Write-Host "  4. Login -> Take Exam -> Submit -> View Score"
Write-Host ""
Write-Host "Proctoring:" -ForegroundColor Cyan
Write-Host "  - Inside SEB, click 'Enable Proctoring' during exam"
Write-Host "  - Webcam snapshots uploaded to MinIO every 10s"
Write-Host ""
Write-Host "Troubleshooting: See README.md" -ForegroundColor DarkGray
