$apiFile = "C:\final\API.txt"
$oauthEnv = "C:\final\secrets\oauth.env"
$integrationsEnv = "C:\final\secrets\integrations.env"
$mailEnv = "C:\final\secrets\mail.env"

if (-not (Test-Path $apiFile)) {
    Write-Error "BLOCKER: API.txt missing"
    exit 1
}

# Backup function
function Backup-File($path) {
    if (Test-Path $path) {
        $backup = "$path.bak-$(Get-Date -Format 'yyyyMMdd-HHmm')"
        Copy-Item $path $backup -Force
        Write-Host "Backed up $path to $backup"
    }
}

Backup-File $oauthEnv
Backup-File $integrationsEnv
Backup-File $mailEnv

# Read API.txt
$content = Get-Content $apiFile -Raw

# Helper to extract value by regex list in a specific section
function Get-Value($text, $sectionHeader, $patterns) {
    # Extract section
    # Matches from #Header until next #Header or End of String
    if ($text -match "(?ms)$sectionHeader(.*?)(?=\r?\n#|\Z)") {
        $section = $matches[1]
        foreach ($pat in $patterns) {
            # Regex: Label followed by optional whitespace, colon/equals, optional whitespace, then the value (rest of line)
            if ($section -match "(?m)^.*$pat\s*[:=]\s*(.*)$") {
                return $matches[1].Trim()
            }
        }
    }
    return $null
}

# 1. Google
$g_id = Get-Value $content "#Google" @("Client ID", "ClientID", "İstemci Kimliği", "Client_ID")
$g_secret = Get-Value $content "#Google" @("Client Secret", "ClientSecret", "İstemci Gizli Değeri", "İstemci Gizli Kimliği", "Client_Secret")

# 2. Microsoft
$ms_id = Get-Value $content "#Microsoft" @("Uygulama Kimliği", "Application ID", "Client ID")
$ms_secret = Get-Value $content "#Microsoft" @("İstemci Gizli Değeri", "İstemci Gizli Kimliği", "Client Secret")
$ms_tenant = Get-Value $content "#Microsoft" @("Dizin Kimliği", "Directory ID", "Tenant ID")

# 3. Resend
$resend_key = Get-Value $content "#Resend" @("API Key", "Resend API Key")

# 4. Mattermost
$mm_token = Get-Value $content "#Mattermost" @("Access Token", "Erişim Anahtarı")
if (-not $mm_token) {
    $mm_token = Get-Value $content "#Mattermost" @("Token")
}

# Update oauth.env
$oauthContent = @()
if (Test-Path $oauthEnv) { $oauthContent = Get-Content $oauthEnv }

# Default values
$defaults = @{
    "MS_ISSUER" = "https://login.microsoftonline.com/common/v2.0"
    "BACKEND_BASE_URL" = "http://localhost:3000"
    "FRONTEND_BASE_URL" = "http://localhost"
}

# Helper to set or append env var
function Set-EnvVar($lines, $key, $value) {
    if ([string]::IsNullOrWhiteSpace($value)) { return $lines }
    $found = $false
    $newLines = @()
    foreach ($line in $lines) {
        if ($line -match "^$key=") {
            $newLines += "$key=$value"
            $found = $true
        } else {
            $newLines += $line
        }
    }
    if (-not $found) {
        $newLines += "$key=$value"
    }
    return $newLines
}

if ($g_id) { $oauthContent = Set-EnvVar $oauthContent "GOOGLE_CLIENT_ID" $g_id }
if ($g_secret) { $oauthContent = Set-EnvVar $oauthContent "GOOGLE_CLIENT_SECRET" $g_secret }
if ($ms_id) { $oauthContent = Set-EnvVar $oauthContent "MS_CLIENT_ID" $ms_id }
if ($ms_secret) { $oauthContent = Set-EnvVar $oauthContent "MS_CLIENT_SECRET" $ms_secret }
if ($ms_tenant) { $oauthContent = Set-EnvVar $oauthContent "MS_TENANT_ID" $ms_tenant }

foreach ($key in $defaults.Keys) {
    # Only add defaults if not present (or we can enforce them, but instructions said "yoksa ekle")
    $exists = $oauthContent | Where-Object { $_ -match "^$key=" }
    if (-not $exists) {
        $oauthContent += "$key=$($defaults[$key])"
    }
}
$oauthContent | Out-File $oauthEnv -Encoding UTF8
Write-Host "Updated $oauthEnv"

# Update integrations.env
$intContent = @()
if (Test-Path $integrationsEnv) { $intContent = Get-Content $integrationsEnv }
if ($mm_token) { 
    $intContent = Set-EnvVar $intContent "MATTERMOST_TOKEN" $mm_token 
    $intContent | Out-File $integrationsEnv -Encoding UTF8
    Write-Host "Updated $integrationsEnv"
}

# Update mail.env (Create if needed)
if ($resend_key) {
    $mailContent = @()
    if (Test-Path $mailEnv) { $mailContent = Get-Content $mailEnv }
    $mailContent = Set-EnvVar $mailContent "RESEND_API_KEY" $resend_key
    $mailContent | Out-File $mailEnv -Encoding UTF8
    Write-Host "Updated $mailEnv"
}

# Report Function (Masked)
function Mask($val) {
    if ([string]::IsNullOrWhiteSpace($val)) { return "MISSING" }
    if ($val.Length -le 8) { return "****" }
    return $val.Substring(0, 4) + "***" + $val.Substring($val.Length - 4)
}

Write-Host "--- REPORT ---"
Write-Host "GOOGLE_CLIENT_ID: $(Mask $g_id)"
Write-Host "GOOGLE_CLIENT_SECRET: $(Mask $g_secret)"
Write-Host "MS_CLIENT_ID: $(Mask $ms_id)"
Write-Host "MS_CLIENT_SECRET: $(Mask $ms_secret)"
Write-Host "MS_TENANT_ID: $(Mask $ms_tenant)"
Write-Host "MATTERMOST_TOKEN: $(Mask $mm_token)"
Write-Host "RESEND_API_KEY: $(Mask $resend_key)"
