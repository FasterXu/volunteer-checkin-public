param(
    [string]$Url = "https://volunteer-checkin-fasterxu.onrender.com/health",
    [string]$LogPath = (Join-Path ([Environment]::GetFolderPath("LocalApplicationData")) "VolunteerCheckin\keepalive.log"),
    [ValidateRange(5, 300)]
    [int]$TimeoutSeconds = 90
)

$ErrorActionPreference = "Stop"
$checkedAt = Get-Date
$stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
$statusCode = 0
$responseBody = ""
$succeeded = $false

try {
    $response = Invoke-WebRequest -Uri $Url -Method Get -UseBasicParsing -TimeoutSec $TimeoutSeconds -Headers @{
        "Cache-Control" = "no-cache"
        "User-Agent" = "VolunteerCheckin-LocalMonitor/1.0"
    }
    $statusCode = [int]$response.StatusCode
    $responseBody = [string]$response.Content
    $succeeded = $statusCode -ge 200 -and $statusCode -lt 300
}
catch {
    if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
        $statusCode = [int]$_.Exception.Response.StatusCode
    }
    $responseBody = $_.Exception.Message
}
finally {
    $stopwatch.Stop()
}

$singleLineBody = ($responseBody -replace "[\r\n]+", " " -replace "\s{2,}", " ").Trim()
if ($singleLineBody.Length -gt 500) {
    $singleLineBody = $singleLineBody.Substring(0, 500) + "..."
}

$state = if ($succeeded) { "OK" } else { "FAIL" }
$line = "[{0}] {1} status={2} elapsed_ms={3} url={4} response={5}" -f `
    $checkedAt.ToString("yyyy-MM-dd HH:mm:ss zzz"), `
    $state, `
    $statusCode, `
    $stopwatch.ElapsedMilliseconds, `
    $Url, `
    $singleLineBody

$logDirectory = Split-Path -Parent $LogPath
if ($logDirectory -and -not (Test-Path -LiteralPath $logDirectory)) {
    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
}
Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8

if ($succeeded) {
    Write-Host $line -ForegroundColor Green
    exit 0
}

Write-Host $line -ForegroundColor Red
exit 1
