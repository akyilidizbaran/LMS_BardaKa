$ErrorActionPreference = "Stop"
$Url = "http://localhost/api/exam/config"
$Dest = "C:\final\lms_exam.seb"

Write-Host "Downloading SEB Config from $Url..."
Invoke-WebRequest -Uri $Url -OutFile $Dest

$Bytes = Get-Content -Path $Dest -Encoding Byte -TotalCount 64
Write-Host "First 64 bytes (Hex Dump):"
$Bytes | Format-Hex

$Size = (Get-Item $Dest).Length
Write-Host "File Size: $Size bytes"

if ($Size -lt 200) {
    Write-Error "File too small (< 200 bytes). Invalid config."
} else {
    Write-Host "Size OK."
}
