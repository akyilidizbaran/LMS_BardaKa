# Test Milestone 3 MinIO Setup
$ErrorActionPreference = "Stop"

$minioUrl = "http://localhost:9000"
$consoleUrl = "http://localhost:9001"

Write-Host "Testing MinIO Infrastructure..." -ForegroundColor Cyan

# 1. Check Ports
$conn9000 = Test-NetConnection -ComputerName localhost -Port 9000 -InformationLevel Quiet
if ($conn9000) { Write-Host "PASS: Port 9000 (API) Open" -ForegroundColor Green } else { Write-Error "FAIL: Port 9000 Closed" }

$conn9001 = Test-NetConnection -ComputerName localhost -Port 9001 -InformationLevel Quiet
if ($conn9001) { Write-Host "PASS: Port 9001 (Console) Open" -ForegroundColor Green } else { Write-Error "FAIL: Port 9001 Closed" }

# 2. Check Health Endpoint
try {
    $health = Invoke-RestMethod -Uri "$minioUrl/minio/health/live" -Method Get
    Write-Host "PASS: MinIO Health Check OK" -ForegroundColor Green
} catch {
    Write-Error "FAIL: MinIO Health Check $_"
}

Write-Host "MinIO Setup Verification Complete." -ForegroundColor Green
Write-Host "Bucket 'lms-files' should satisfy: http://localhost:9001/browser/lms-files"
