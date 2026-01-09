$baseUrl = "http://localhost:3000"
$logFile = "C:\final\_audit\logs\test_mattermost_notify.log"

function Log-Output($msg) {
    Write-Host $msg
    Add-Content -Path $logFile -Value "$(Get-Date): $msg"
}

Log-Output "Starting Verification for Mattermost Integration..."

# 1. Health & Ready Check
try {
    $res = Invoke-RestMethod -Uri "$baseUrl/healthz" -Method Get
    if ($res.ok) { Log-Output "PASS: /healthz" } else { Log-Output "FAIL: /healthz" }
    
    $res = Invoke-RestMethod -Uri "$baseUrl/readyz" -Method Get
    if ($res.ready) { Log-Output "PASS: /readyz" } else { Log-Output "FAIL: /readyz" }
} catch {
    Log-Output "FAIL: Backend Health check error: $($_.Exception.Message)"
}

# 2. Test Manual Notification Endpoint
try {
    $body = @{ message = "Automated Test Message from Verification Script $(Get-Date)" } | ConvertTo-Json
    $res = Invoke-RestMethod -Uri "$baseUrl/api/mattermost/test-post" -Method Post -Body $body -ContentType "application/json"
    
    if ($res.ok -eq $true -and $res.posted -eq $true) {
        Log-Output "PASS: /api/mattermost/test-post (Posted to: $($res.channel))"
    } else {
        Log-Output "FAIL: /api/mattermost/test-post - Response indicated failure"
    }
} catch {
    Log-Output "FAIL: /api/mattermost/test-post Error: $($_.Exception.Message)"
}

# 3. Test Room Creation with Notification
try {
    $body = @{ courseId = "CS101"; title = "Intro to Integration" } | ConvertTo-Json
    $res = Invoke-RestMethod -Uri "$baseUrl/api/jitsi/rooms" -Method Post -Body $body -ContentType "application/json"
    
    if ($res.mattermostNotified -eq $true) {
        Log-Output "PASS: /api/jitsi/rooms Notification (mattermostNotified: true)"
    } else {
        Log-Output "WARN: /api/jitsi/rooms Notification Failed (mattermostNotified: false). Error: $($res.mattermostError)"
    }
    
    $joinVal = $res.joinUrl
    if (-not $joinVal) { $joinVal = $res.join_url }
    if (-not $joinVal) { $joinVal = $res.meetingUrl }

    if ($joinVal) {
        Log-Output "PASS: /api/jitsi/rooms Creation (URL: $joinVal)"
    } else {
        Log-Output "FAIL: /api/jitsi/rooms Creation (No Join URL). Keys: $($res | Get-Member -MemberType NoteProperty | Select-Object -ExpandProperty Name)"
    }

} catch {
    Log-Output "FAIL: /api/jitsi/rooms Error: $($_.Exception.Message)"
}

Log-Output "Verification Complete."
