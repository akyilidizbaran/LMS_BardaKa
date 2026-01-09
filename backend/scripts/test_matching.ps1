
$ErrorActionPreference = "Stop"
$API_BASE = "http://127.0.0.1:3000/api"

function Login-User($email, $role) {
    $body = @{ email = $email; role = $role } | ConvertTo-Json
    $res = Invoke-RestMethod -Uri "$API_BASE/auth/dev-login" -Method Post -Body $body -ContentType "application/json"
    return $res
}

try {
    Write-Host "1. Logging in..."
    $instructor = Login-User "instructor@example.com" "instructor"
    $iToken = $instructor.accessToken
    Write-Host "Instructor logged in."

    $student = Login-User "student@example.com" "student"
    $sToken = $student.accessToken
    Write-Host "Student logged in."

    # Get Course
    Write-Host "Fetching courses..."
    $courses = Invoke-RestMethod -Uri "$API_BASE/courses" -Method Get -Headers @{ Authorization = "Bearer $iToken" }
    if ($courses.Count -eq 0) { throw "No courses found" }
    $courseId = $courses[0].id
    Write-Host "Using Course: $($courses[0].code)"

    # Create Question
    Write-Host "2. Creating Matching Question..."
    $qBody = @{
        prompt = "Match test PS"
        type = "matching"
        choices = @(
            @{ left = "X"; right = "1" },
            @{ left = "Y"; right = "2" }
        )
        correctKey = @{
            pairs = @(
                @{ left = "X"; right = "1" },
                @{ left = "Y"; right = "2" }
            )
        }
    } | ConvertTo-Json -Depth 5

    $question = Invoke-RestMethod -Uri "$API_BASE/qbank/questions" -Method Post -Body $qBody -ContentType "application/json" -Headers @{ Authorization = "Bearer $iToken" }
    Write-Host "Question Created: $($question.id)"

    # Create Exam
    Write-Host "3. Creating Exam..."
    $eBody = @{
        courseId = $courseId
        title = "Matching PS Test"
        timeLimitMinutes = 10
    } | ConvertTo-Json
    $exam = Invoke-RestMethod -Uri "$API_BASE/exams" -Method Post -Body $eBody -ContentType "application/json" -Headers @{ Authorization = "Bearer $iToken" }
    Write-Host "Exam Created: $($exam.id)"

    # Add Question
    Write-Host "4. Adding Question..."
    $eqBody = @{
        qbankQuestionId = $question.id
        points = 10
    } | ConvertTo-Json
    Invoke-RestMethod -Uri "$API_BASE/exams/$($exam.id)/questions" -Method Post -Body $eqBody -ContentType "application/json" -Headers @{ Authorization = "Bearer $iToken" }

    # Publish
    Write-Host "5. Publishing Exam..."
    $pBody = @{ status = "published" } | ConvertTo-Json
    Invoke-RestMethod -Uri "$API_BASE/exams/$($exam.id)" -Method Patch -Body $pBody -ContentType "application/json" -Headers @{ Authorization = "Bearer $iToken" }

    # Student Start
    Write-Host "6. Student Starting Exam..."
    try {
        $attempt = Invoke-RestMethod -Uri "$API_BASE/exams/$($exam.id)/start" -Method Post -Headers @{ Authorization = "Bearer $sToken" }
    } catch {
        # Enroll if 400/403
        Write-Host "Start failed, enrolling..."
        Invoke-RestMethod -Uri "$API_BASE/courses/$($courses[0].code)/enroll" -Method Post -Headers @{ Authorization = "Bearer $sToken" }
        $attempt = Invoke-RestMethod -Uri "$API_BASE/exams/$($exam.id)/start" -Method Post -Headers @{ Authorization = "Bearer $sToken" }
    }

    # Submit
    Write-Host "7. Submitting Correct Answer..."
    # Answer format: { qId: { X: "1", Y: "2" } }
    $ansObj = @{}
    $ansInner = @{ "X" = "1"; "Y" = "2" }
    $ansObj.Add($question.id, $ansInner)
    
    $sBody = @{ answers = $ansObj } | ConvertTo-Json -Depth 5
    
    $result = Invoke-RestMethod -Uri "$API_BASE/exams/$($exam.id)/submit" -Method Post -Body $sBody -ContentType "application/json" -Headers @{ Authorization = "Bearer $sToken" }
    
    Write-Host "8. Result: Score $($result.score) / $($result.maxScore)"

    if ($result.score -eq 10) {
        Write-Host "SUCCESS_VERIFIED"
    } else {
        Write-Host "FAILURE: Score mismatch"
        exit 1
    }

} catch {
    Write-Error $_
    exit 1
}
