$backendUrl = "http://localhost:3000"
$logFile = "C:\final\_audit\logs\test_milestone2_courses_enrollments.log"
$cookieFile = "C:\final\_audit\logs\cookies_m2.txt"

function Log-Output($msg) {
    Write-Host $msg
    Add-Content -Path $logFile -Value "$(Get-Date): $msg"
}

Log-Output "Starting Milestone 2 Verification..."

# 1. Health
try {
    Invoke-RestMethod -Uri "$backendUrl/healthz" -Method Get
    Log-Output "PASS: Backend Health"
} catch {
    Log-Output "FAIL: Backend Health"
    exit
}

# 2. Note on Auth
Log-Output "NOTE: This script cannot perform OAuth login automatically. It assumes you will log in manually via Frontend."
Log-Output "Manual Test Checklist:"
Log-Output "1. Login as Admin at http://localhost:4000"
Log-Output "2. Create Course 'CS202' 'Intro to Algo'"
Log-Output "3. Enroll a dummy email (if exists) as 'student'"
Log-Output "4. Select Course -> Create Session -> Verify it appears in list"
Log-Output "5. Click Join -> Verify Jitsi opens"

# 3. Automated check of session listing (Public endpoint fallback or requires known cookie)
# Since we can't easily script the OAuth flow here without puppeteer/browser tool, 
# we will just check if the backend routes exist by firing a request that expects 401.

try {
    Invoke-RestMethod -Uri "$backendUrl/api/courses" -Method Get
    Log-Output "FAIL: /api/courses should be protected (Expected 401)"
} catch {
    if ($_.Exception.Response.StatusCode -eq [System.Net.HttpStatusCode]::Unauthorized) {
        Log-Output "PASS: /api/courses is protected (401)"
    } else {
        Log-Output "FAIL: /api/courses returned unanticipated status: $($_.Exception.Response.StatusCode)"
    }
}

Log-Output "Verification Script Complete. Perform manual steps."
