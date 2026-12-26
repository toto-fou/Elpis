# desktop-agent -- WINDOWS installer (OFFLINE setup + auto-start).
#   - prepares the environment through run.ps1: embedded (standalone) Python + REAL
#     venv + embedded wheels, with NO internet connection;
#   - offers a scheduled task "at logon" (interactive session = GUI control
#     possible; a session-0 Windows service would see a black screen).
# Run it in the user's session. Non-interactive: DESKTOP_SERVICE=1.
#
# Encoding NOTE: 100% ASCII required. PowerShell 5.1 reads .ps1 files without BOM
# as ANSI; an accent / long dash breaks parsing. No accents, no bullets.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$Here = (Get-Location).Path

Write-Host "-> Offline setup (embedded Python + venv + dependencies) ..."
& powershell -NoProfile -ExecutionPolicy Bypass -File "$Here\run.ps1" -SetupOnly
if ($LASTEXITCODE -ne 0) { Write-Error "The setup failed (see the messages above)."; exit 1 }

$TokenFile = Join-Path $Here 'agent_token.txt'
if (Test-Path $TokenFile) {
    Write-Host "[OK] Agent token (enter it in Elpis): $((Get-Content $TokenFile -Raw).Trim())"
}

$Port = if ($env:DESKTOP_AGENT_PORT) { $env:DESKTOP_AGENT_PORT } else { '8765' }

# -- Auto-start: ONLOGON scheduled task (interactive session) --
$Svc = $env:DESKTOP_SERVICE
if (-not $Svc -and [Environment]::UserInteractive) {
    $ans = Read-Host "Start the agent automatically at logon? [y/N]"
    if ($ans -match '^[oOyY]') { $Svc = '1' } else { $Svc = '0' }
}
if ($Svc -eq '1') {
    $tr = "powershell -NoProfile -ExecutionPolicy Bypass -File `"$Here\run.ps1`" -Background"
    if ($env:DESKTOP_AGENT_INSECURE -eq '1') { $tr = "cmd /c set DESKTOP_AGENT_INSECURE=1&& $tr" }
    schtasks /Create /TN "desktop-agent" /SC ONLOGON /RL LIMITED /TR $tr /F | Out-Null
    Write-Host "[OK] Task 'desktop-agent' created (starts at each logon)."
    schtasks /Run /TN "desktop-agent" | Out-Null
    Write-Host "[OK] Agent started in the background (port $Port)."
} else {
    Write-Host "[OK] Installed. Double-click run.bat to (re)start the agent (port $Port)."
}
