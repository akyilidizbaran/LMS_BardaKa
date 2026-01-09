$baseUrl = "http://localhost:3000"
$logFile = "C:\final\_audit\logs\test_jitsi_db.log"

function Log-Output($msg) {
    Write-Host $msg
    Add-Content -Path $logFile -Value "$(Get-Date): $msg"
}

Log-Output "Starting Verification for Jitsi Backend..."

# 1. Health Check
try {
    $res = Invoke-RestMethod -Uri "$baseUrl/healthz" -Method Get
    if ($res.ok -eq $true) { Log-Output "PASS: /healthz" } else { Log-Output "FAIL: /healthz response invalid" }
} catch {
    Log-Output "FAIL: /healthz $($_.Exception.Message)"
}

# 2. Ready Check (DB)
try {
    $res = Invoke-RestMethod -Uri "$baseUrl/readyz" -Method Get
    if ($res.ready -eq $true) { Log-Output "PASS: /readyz (DB is connected)" } else { Log-Output "FAIL: /readyz response invalid" }
} catch {
    Log-Output "FAIL: /readyz $($_.Exception.Message)"
}

# 3. Create Room
$testCourseId = "MATH101"
$testTitle = " Calculus 1 Live"
$body = @{
    courseId = $testCourseId
    title = $testTitle
    durationMin = 60
} | ConvertTo-Json

$createdId = $null

try {
    $res = Invoke-RestMethod -Uri "$baseUrl/api/jitsi/rooms" -Method Post -Body $body -ContentType "application/json"
    if ($res.id -and $res.room_name -match "^lms-MATH101-") {
        Log-Output "PASS: POST /api/jitsi/rooms (ID: $($res.id), Room: $($res.room_name))"
        $createdId = $res.id
    } else {
        Log-Output "FAIL: POST /api/jitsi/rooms - Invalid response structure"
    }
} catch {
    Log-Output "FAIL: POST /api/jitsi/rooms $($_.Exception.Message)"
}

# 4. Get Room by ID
if ($createdId) {
    try {
        $res = Invoke-RestMethod -Uri "$baseUrl/api/jitsi/rooms/$createdId" -Method Get
        if ($res.course_id -eq $testCourseId) {
            Log-Output "PASS: GET /api/jitsi/rooms/:id"
        } else {
            Log-Output "FAIL: GET /api/jitsi/rooms/:id - Content mismatch"
        }
    } catch {
        Log-Output "FAIL: GET /api/jitsi/rooms/:id $($_.Exception.Message)"
    }
} else {
    Log-Output "SKIP: GET /api/jitsi/rooms/:id (No ID to test)"
}

# 5. List Rooms
try {
    $res = Invoke-RestMethod -Uri "$baseUrl/api/jitsi/rooms?courseId=$testCourseId" -Method Get
    if ($res.Count -ge 1) {
        Log-Output "PASS: GET /api/jitsi/rooms?courseId=... (Count: $($res.Count))"
    } else {
        Log-Output "FAIL: GET /api/jitsi/rooms - List empty or invalid"
    }
} catch {
    Log-Output "FAIL: GET /api/jitsi/rooms $($_.Exception.Message)"
}

Log-Output "Verification Complete."
