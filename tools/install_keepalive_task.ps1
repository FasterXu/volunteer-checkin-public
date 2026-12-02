param(
    [string]$Url = "https://volunteer-checkin-fasterxu.onrender.com/health",
    [ValidateRange(1, 1440)]
    [int]$IntervalMinutes = 10,
    [string]$TaskName = "VolunteerCheckinKeepAlive",
    [string]$LogPath = (Join-Path ([Environment]::GetFolderPath("LocalApplicationData")) "VolunteerCheckin\keepalive.log"),
    [switch]$RunNow
)

$ErrorActionPreference = "Stop"
$checkScript = Join-Path $PSScriptRoot "check_url.ps1"
if (-not (Test-Path -LiteralPath $checkScript)) {
    throw "Health-check script not found: $checkScript"
}

$powershellPath = Join-Path $PSHOME "powershell.exe"
$arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}" -Url "{1}" -LogPath "{2}"' -f `
    $checkScript.Replace('"', '\"'), `
    $Url.Replace('"', '\"'), `
    $LogPath.Replace('"', '\"')

$action = New-ScheduledTaskAction -Execute $powershellPath -Argument $arguments
$trigger = New-ScheduledTaskTrigger `
    -Once `
    -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) `
    -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 3)
$currentIdentity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $currentIdentity.User) {
    throw "Unable to read the current Windows user SID."
}
$principal = New-ScheduledTaskPrincipal `
    -UserId $currentIdentity.User.Value `
    -LogonType Interactive `
    -RunLevel Limited

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Principal $principal `
    -Description "Periodically check the volunteer check-in health endpoint and record its status." `
    -Force | Out-Null

if ($RunNow) {
    Start-ScheduledTask -TaskName $TaskName
}

Write-Host "Scheduled task created: $TaskName" -ForegroundColor Green
Write-Host "Interval: every $IntervalMinutes minutes"
Write-Host "URL: $Url"
Write-Host "Status log: $LogPath"
Write-Host "The computer must remain powered on, online, and signed in. Locking the screen is supported."
