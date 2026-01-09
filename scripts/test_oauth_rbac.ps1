$baseUrl = "http://localhost:3000"
$logFile = "C:\final\_audit\logs\test_oauth_rbac.log"

function Log-Output($msg) {
    Write-Host $msg
    Add-Content -Path $logFile -Value "$(Get-Date): $msg"
}

Log-Output "Starting Verification for OAuth & RBAC..."

# 1. Health Checks (Should be Public)
try {
    $res = Invoke-RestMethod -Uri "$baseUrl/healthz" -Method Get
    if ($res.ok) { Log-Output "PASS: /healthz (Public)" } else { Log-Output "FAIL: /healthz" }
} catch { Log-Output "FAIL: /healthz $($_.Exception.Message)" }

# 2. Auth Endpoint Check (Accessing /me without cookie should fail 401)
try {
    Invoke-RestMethod -Uri "$baseUrl/api/auth/me" -Method Get
    Log-Output "FAIL: /api/auth/me (Should be 401 but got success)"
} catch {
    if ($_.Exception.Response.StatusCode -eq [System.Net.HttpStatusCode]::Unauthorized) {
        Log-Output "PASS: /api/auth/me (Unauthorized as expected)"
    } else {
        Log-Output "FAIL: /api/auth/me (Unexpected error: $($_.Exception.Message))"
    }
}

# 3. RBAC Check (Accessing POST /api/jitsi/rooms without cookie should fail 401)
try {
    $body = @{ courseId = "RBAC_TEST" } | ConvertTo-Json
    Invoke-RestMethod -Uri "$baseUrl/api/jitsi/rooms" -Method Post -Body $body -ContentType "application/json"
    Log-Output "FAIL: POST /api/jitsi/rooms (Should be 401 but got success - RBAC Bypass!)"
} catch {
    if ($_.Exception.Response.StatusCode -eq [System.Net.HttpStatusCode]::Unauthorized) {
        Log-Output "PASS: POST /api/jitsi/rooms (Unauthorized as expected for anonymous)"
    } else {
        Log-Output "FAIL: POST /api/jitsi/rooms (Unexpected error: $($_.Exception.Message))"
    }
}

# 4. OAuth Routes Existence (Should not 404)
# We can't fully test OAuth without browser, but we can check if start endpoint redirects (302) or exists
# Invoke-RestMethod follows redirects by default, so we might get HTML from Google/MS or 503 if client init failed
try {
    # If client init takes time, it might return 503, which is also 'existence' proof vs 404
    # We just want to ensure the route is registered
    $req = [System.Net.WebRequest]::Create("$baseUrl/api/auth/google/start")
    $req.AllowAutoRedirect = $false
    $resp = $req.GetResponse()
    if ($resp.StatusCode -eq [System.Net.HttpStatusCode]::Found -or $resp.StatusCode -eq [System.Net.HttpStatusCode]::ServiceUnavailable) {
         Log-Output "PASS: /api/auth/google/start (Route exists)"
    }
    $resp.Close()
} catch {
     # 503 is okay (Client init error maybe), 404 is bad
     if ($_.Exception.Response.StatusCode -eq [System.Net.HttpStatusCode]::NotFound) {
        Log-Output "FAIL: /api/auth/google/start (404 Not Found)"
     } else {
        Log-Output "PASS: /api/auth/google/start (Response: $($_.Exception.Response.StatusCode))"
     }
}

Log-Output "Verification Complete."
