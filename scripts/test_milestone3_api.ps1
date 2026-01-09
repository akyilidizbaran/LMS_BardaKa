# Test Milestone 3 API & UI
$ErrorActionPreference = "Stop"
$api = "http://localhost:3000"

Write-Host "Milestone 3 Verification Script" -ForegroundColor Cyan

# 1. Check Infrastructure
Write-Host "1. Checking MinIO..."
$conn = Test-NetConnection -ComputerName localhost -Port 9000 -InformationLevel Quiet
if ($conn) { Write-Host "PASS: MinIO Port 9000 Open" -ForegroundColor Green } else { Write-Error "FAIL: MinIO Port Closed" }

# 2. Check Backend Health
try {
    Invoke-RestMethod "$api/healthz"
    Write-Host "PASS: Backend Health" -ForegroundColor Green
} catch {
    Write-Error "FAIL: Backend Health"
}

# 3. Manual Steps
Write-Host "`n--- MANUAL VERIFICATION REQUIRED ---" -ForegroundColor Yellow
Write-Host "Because authentication is OAuth-based and file uploads require browser interaction, please perform:"
Write-Host "1. Open http://localhost:4000"
Write-Host "2. Login"
Write-Host "3. Create/Select a Course"
Write-Host "4. Go to 'Materials' tab -> Add a Link"
Write-Host "5. Go to 'Assignments' tab -> Create Assignment"
Write-Host "6. (As Student) Upload a file to the assignment"
Write-Host "7. Check Mattermost for notification"
Write-Host "8. (As Instructor) Check 'View Submission' (if implemented) or DB check"

Write-Host "`nDB Check Command:"
Write-Host "docker exec -i core-postgres-1 psql -U lms -d lms -c 'SELECT * FROM submissions;'"
