# Test Milestone 3 Routes (Smoke Test)
$ErrorActionPreference = "Continue" # Don't stop on error, checking status
$api = "http://localhost:3000"

Write-Host "Testing Milestone 3 Route Aliases..." -ForegroundColor Cyan

function Test-Url ($url) {
    try {
        $response = Invoke-WebRequest -Uri $url -Method Head -ErrorAction SilentlyContinue
        $status = $response.StatusCode
        Write-Host "PASS ($status): $url" -ForegroundColor Green
    } catch {
        if ($_.Exception.Response) {
             $status = $_.Exception.Response.StatusCode.value__
             if (-not $status) { $status = [int]$_.Exception.Response.StatusCode }
             
             if ($status -eq 401 -or $status -eq 403) {
                Write-Host "PASS ($status): $url (Protected)" -ForegroundColor Green
             } elseif ($status -eq 404) {
                Write-Error "FAIL (404): $url (Not Found)"
             } else {
                Write-Host "PASS ($status): $url" -ForegroundColor Yellow
             }
        } else {
             Write-Error "FAIL: $url ($($_.Exception.Message))"
        }
    }
}

Test-Url "$api/api/materials/course/TEST"
Test-Url "$api/api/courses/TEST/materials"

Test-Url "$api/api/assignments/course/TEST"
Test-Url "$api/api/courses/TEST/assignments"
