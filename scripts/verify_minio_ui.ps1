# verify_minio_ui.ps1
# Verifies MinIO Console is accessible and bucket/proctoring data exists

$ErrorActionPreference = "Continue"

Write-Host ""
Write-Host "=== MinIO Console Verification ===" -ForegroundColor Cyan
Write-Host ""

# 1. Check containers running
Write-Host "[1/4] Checking MinIO container..." -ForegroundColor Yellow
$minioRunning = docker ps --filter "name=final-minio-1" --format "{{.Status}}" 2>$null
if ($minioRunning -like "*Up*") {
    Write-Host "   -> MinIO container: RUNNING" -ForegroundColor Green
} else {
    Write-Host "   -> MinIO container: NOT RUNNING" -ForegroundColor Red
    Write-Host "   Run: docker compose -f docker-compose.prod.yml up -d" -ForegroundColor DarkGray
    exit 1
}

# 2. Check Console reachable
Write-Host "[2/4] Checking MinIO Console (http://localhost:19001)..." -ForegroundColor Yellow
try {
    $response = Invoke-WebRequest -Uri "http://localhost:19001" -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
    if ($response.StatusCode -eq 200 -or $response.StatusCode -eq 302) {
        Write-Host "   -> Console: REACHABLE (Status $($response.StatusCode))" -ForegroundColor Green
    }
} catch {
    Write-Host "   -> Console: NOT REACHABLE" -ForegroundColor Red
    Write-Host "   Ensure ports 19001:9001 are exposed in docker-compose.prod.yml" -ForegroundColor DarkGray
    exit 1
}

# 3. Check API health
Write-Host "[3/4] Checking MinIO API (http://localhost:19000)..." -ForegroundColor Yellow
try {
    $health = Invoke-WebRequest -Uri "http://localhost:19000/minio/health/ready" -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
    Write-Host "   -> API: HEALTHY" -ForegroundColor Green
} catch {
    Write-Host "   -> API: Health check failed (may still work)" -ForegroundColor Yellow
}

# 4. Check bucket and proctoring files via mc inside container
Write-Host "[4/4] Checking bucket and proctoring files..." -ForegroundColor Yellow

# Get credentials from container env
$minioUser = docker exec final-minio-1 sh -c 'echo $MINIO_ROOT_USER' 2>$null
$minioPass = docker exec final-minio-1 sh -c 'echo $MINIO_ROOT_PASSWORD' 2>$null

if ([string]::IsNullOrEmpty($minioUser)) {
    Write-Host "   -> Could not read MINIO_ROOT_USER from container" -ForegroundColor Yellow
    $minioUser = "minioadmin"
}

# Setup alias inside minio container (it persists mc)
docker exec final-minio-1 sh -c "mc alias set myminio http://localhost:9000 $minioUser $minioPass" 2>$null | Out-Null

# Check bucket exists
$bucketCheck = docker exec final-minio-1 sh -c "mc ls myminio/lms-files 2>&1"
if ($bucketCheck -like "*ERROR*") {
    Write-Host "   -> Bucket lms-files: NOT FOUND" -ForegroundColor Red
} else {
    Write-Host "   -> Bucket lms-files: EXISTS" -ForegroundColor Green
}

# Find proctoring files
$proctoringFiles = docker exec final-minio-1 sh -c "mc find myminio/lms-files/proctoring --name '*.jpg' --maxdepth 10 2>&1"
if ([string]::IsNullOrEmpty($proctoringFiles) -or $proctoringFiles -like "*ERROR*") {
    Write-Host "   -> Proctoring snapshots: NONE FOUND (run exam with proctoring enabled)" -ForegroundColor Yellow
} else {
    $fileCount = ($proctoringFiles -split "`n").Count
    Write-Host "   -> Proctoring snapshots: FOUND ($fileCount files)" -ForegroundColor Green
    Write-Host ""
    Write-Host "   Sample files:" -ForegroundColor DarkGray
    $proctoringFiles -split "`n" | Select-Object -First 5 | ForEach-Object { Write-Host "     $_" -ForegroundColor DarkGray }
}

Write-Host ""
Write-Host "=== MinIO Console Access ===" -ForegroundColor Green
Write-Host ""
Write-Host "URL:      http://localhost:19001"
Write-Host "User:     $minioUser"
Write-Host "Password: (see secrets/minio.env)"
Write-Host ""
Write-Host "To view proctoring images:" -ForegroundColor Cyan
Write-Host "  1. Login to http://localhost:19001"
Write-Host "  2. Navigate to: Object Browser > lms-files > proctoring > <sessionId>"
Write-Host "  3. Click on any webcam_*.jpg to preview"
Write-Host ""
