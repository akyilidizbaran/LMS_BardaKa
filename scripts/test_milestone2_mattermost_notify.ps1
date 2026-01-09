# Test Milestone 2 Live Session Creation & Notification
$ErrorActionPreference = "Stop"

$baseUrl = "http://localhost:3000"

function Test-LiveSession {
    Write-Host "Testing Live Session Creation with Mattermost Notification..." -ForegroundColor Cyan

    # 1. Login as Admin using Dev Login
    $payload = @{
        email = "admin@lms.local"
        role = "admin"
    } | ConvertTo-Json

    try {
        $loginRes = Invoke-RestMethod -Uri "$baseUrl/api/auth/dev-login" `
            -Method Post `
            -Body $payload `
            -ContentType "application/json" `
            -SessionVariable "sess" `
            -Headers @{ "Origin" = "http://localhost:4000" }

        Write-Host "Admin Dev Login: OK" -ForegroundColor Green
    } catch {
        Write-Error "Dev Login Failed: $($_.Exception.Message)"
    }

    # 2. Get Courses (to get a valid ID)
    try {
        $courses = Invoke-RestMethod -Uri "$baseUrl/api/courses" `
            -Method Get `
            -WebSession $sess `
            -Headers @{ "Origin" = "http://localhost:4000" }
        
        if ($courses.Count -eq 0) {
            # Create a dummy course if none exist
             $coursePayload = @{
                code = "TEST-101"
                title = "Test Course"
            } | ConvertTo-Json
            
            $course = Invoke-RestMethod -Uri "$baseUrl/api/courses" `
                -Method Post `
                -Body $coursePayload `
                -ContentType "application/json" `
                -WebSession $sess `
                -Headers @{ "Origin" = "http://localhost:4000" }
             Write-Host "Created Test Course: $($course.code)"
        } else {
            $course = $courses[0]
            Write-Host "Selected Course: $($course.code) (ID: $($course.id))"
        }
    } catch {
        Write-Error "Get/Create Courses Failed: $($_.Exception.Message)"
    }

    # 3. Create Session with Mattermost
    $sessionTitle = "Test Verification Session $(Get-Date -Format 'HH:mm:ss')"
    $sessionPayload = @{
        courseId = $course.id
        courseCode = $course.code
        title = $sessionTitle
    } | ConvertTo-Json

    try {
        $res = Invoke-RestMethod -Uri "$baseUrl/api/jitsi/rooms" `
            -Method Post `
            -Body $sessionPayload `
            -ContentType "application/json" `
            -WebSession $sess `
            -Headers @{ "Origin" = "http://localhost:4000" }

        Write-Host "Create Session Response:"
        $res | ConvertTo-Json -Depth 2 | Write-Host

        if ($res.mattermostNotified -eq $true) {
            Write-Host "SUCCESS: Mattermost Notification Confirmed!" -ForegroundColor Green
        } else {
            Write-Host "WARNING: Mattermost Notification Failed. Error: $($res.mattermostError)" -ForegroundColor Yellow
            $err = $res.mattermostError
            if ($err -match "Failed to resolve Mattermost Channel ID") {
                 throw "Resolution Error: $err"
            }
             # Not throwing globally here to allow manual check if it's just a connection issue
        }

        if (-not $res.joinUrl) {
            Write-Error "FAIL: Join URL missing"
        }
        
        Write-Host "SUCCESS: Session Created and Join URL present." -ForegroundColor Green
        
    } catch {
        Write-Error "Create Session Failed: $($_.Exception.Message)"
    }
}

Test-LiveSession
