# desktop-agent -- SELF-CONTAINED, OFFLINE Windows launcher.
#
# First run (no internet):
#   1. extracts the embedded Python (python-build-standalone, in python-win\),
#   2. creates a REAL venv (.venv) with that Python,
#   3. installs the embedded wheels (wheels\windows\) into it -- no connection.
# Next runs: INSTANT start (the venv is reused as it is).
#
# Usage:
#   run.bat                                  double-click: prepares if needed + starts
#   powershell -File run.ps1 -SetupOnly      prepares the venv WITHOUT starting
#   powershell -File run.ps1 -Background     starts without a console (pythonw)
#
# IMPORTANT -- 100% ASCII. PowerShell 5.1 (Win10/11) reads .ps1 files WITHOUT a BOM
# as ANSI: an accent / long dash / curly quote decodes to a byte that closes a
# string and breaks the parsing of the whole script. No accents, no bullets.
param(
    [switch]$SetupOnly,
    [switch]$Background
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$Here = (Get-Location).Path

$PyDir   = Join-Path $Here 'python-win'
$PyExe   = Join-Path $PyDir 'python\python.exe'
$VenvPy  = Join-Path $Here '.venv\Scripts\python.exe'
$VenvPyw = Join-Path $Here '.venv\Scripts\pythonw.exe'
$Wheels  = Join-Path $Here 'wheels\windows'
$Server  = Join-Path $Here 'server.py'

# -- 1. Embedded Python: extract the standalone archive on the first run -------
$arc = Get-ChildItem -Path $PyDir -Filter '*.tar.gz' -ErrorAction SilentlyContinue | Select-Object -First 1
if ((-not (Test-Path $PyExe)) -and $arc) {
    if (-not (Get-Command tar -ErrorAction SilentlyContinue)) {
        Write-Error "tar.exe is missing (Windows 10 1803+ required). Extract '$($arc.Name)' by hand into '$PyDir' (-> python\python.exe), then run again."
        exit 1
    }
    Write-Host "-> Extracting the embedded Python (once) ..."
    & tar -xf $arc.FullName -C $PyDir          # Windows bsdtar handles .tar.gz
}
if (-not (Test-Path $PyExe)) {
    if ($arc) {
        Write-Error "Extraction of the embedded Python failed ($PyExe is missing after tar). Check '$($arc.Name)'."
    } else {
        Write-Error "Embedded Python is missing ($PyDir is empty). Build the bundle with fetch_offline_deps.sh (on the server, with internet)."
    }
    exit 1
}

# -- 2. venv: create if missing --------------------------------------------------
if (-not (Test-Path $VenvPy)) {
    Write-Host "-> Creating the venv ..."
    & $PyExe -m venv .venv
    if (-not (Test-Path $VenvPy)) { Write-Error "The venv could not be created."; exit 1 }
}

# -- 2b. deps: (re)install AS LONG AS pywinauto cannot be imported -------------
# SELF-REPAIRING and idempotent. Covers the cases that left pywinauto missing:
#   1. NEW venv (first run);
#   2. OLD venv created before pywinauto was added (install once skipped);
#   3. pywin32 not registered -- the pythoncom/pywintypes DLLs stay out of reach
#      in a venv, so 'import win32api' (and thus 'import pywinauto') fails.
#
# IMPORTANT (PS 5.1): python and pip write to stderr (pip warnings, traceback of
# a failing import). With $ErrorActionPreference='Stop', a stderr write from a
# native exe -- EVEN redirected to $null -- can raise a TERMINATING
# "NativeCommandError" that aborts the script: this is the error seen "while
# checking pywinauto". So switch to 'Continue' for the WHOLE section and rely
# only on $LASTEXITCODE.
$prevEAP = $ErrorActionPreference
$ErrorActionPreference = 'Continue'

function Test-PyImport([string]$mod) {
    & $VenvPy -c "import $mod" *> $null
    return ($LASTEXITCODE -eq 0)
}

# pywin32 in a venv: put the pythoncom*/pywintypes* DLLs where the loader looks
# for them -- next to the win32 .pyd files AND in Scripts (on the DLL path of the
# venv). Offline, does not touch the system, makes the postinstall unnecessary.
function Repair-Pywin32 {
    $site = Join-Path $Here '.venv\Lib\site-packages'
    $src  = Join-Path $site 'pywin32_system32'
    if (-not (Test-Path $src)) { return }
    foreach ($dst in @((Join-Path $site 'win32'), (Join-Path $Here '.venv\Scripts'))) {
        if (Test-Path $dst) {
            Copy-Item (Join-Path $src '*.dll') $dst -Force -ErrorAction SilentlyContinue
        }
    }
}

if (-not (Test-PyImport 'pywinauto')) {
    Write-Host "-> Installing the dependencies (offline) ..."
    # pyautogui WITHOUT its dependencies (--no-deps): it declares mouseinfo and
    # pymsgbox (GPL-3.0, optional imports). Its useful ones (MIT/BSD) are explicit.
    $pkgs = @('fastapi', 'uvicorn', 'Pillow', 'mss', 'pywinauto',
              'pyscreeze', 'pytweening', 'pygetwindow', 'pyrect', 'pyperclip')
    $NoDeps = Join-Path $Here 'requirements-windows-nodeps.txt'
    if (Test-Path $Wheels) {
        # --no-index: no network. pip resolves ALL transitive deps from wheels\windows.
        & $VenvPy -m pip install --no-index --find-links $Wheels @pkgs
        & $VenvPy -m pip install --no-index --find-links $Wheels --no-deps -r $NoDeps
    } else {
        Write-Host "   (no embedded wheel -- trying ONLINE; run fetch_offline_deps.sh for offline use)"
        & $VenvPy -m pip install @pkgs
        & $VenvPy -m pip install --no-deps -r $NoDeps
    }

    # pywin32: make pythoncom/pywintypes importable. First the robust method
    # (DLL copy, offline); the official postinstall is only a last resort.
    if (-not (Test-PyImport 'win32api')) {
        Write-Host "-> Repairing pywin32 (DLLs in the venv) ..."
        Repair-Pywin32
    }
    if (-not (Test-PyImport 'win32api')) {
        $pw32 = Join-Path $Here '.venv\Scripts\pywin32_postinstall.py'
        if (Test-Path $pw32) {
            Write-Host "-> pywin32 postinstall (fallback) ..."
            & $VenvPy $pw32 -install -silent
            Repair-Pywin32
        }
    }

    if (Test-PyImport 'pywinauto') {
        Write-Host "[OK] Environment ready (pywinauto can be imported)."
    } else {
        Write-Host "[!] pywinauto CANNOT be imported -- degraded mode (clicks work, activate/launch are limited)."
        Write-Host "    Tip: delete the .venv folder and run again for a clean venv."
    }
}

$ErrorActionPreference = $prevEAP

# -- 2c. Token shared with Elpis: generated on the first run, never overwritten --
$TokenFile = Join-Path $Here 'agent_token.txt'
if ($env:DESKTOP_AGENT_TOKEN) {
    [System.IO.File]::WriteAllText($TokenFile, $env:DESKTOP_AGENT_TOKEN.Trim())
    & icacls $TokenFile /inheritance:r /grant:r "$($env:USERNAME):(R,W)" *> $null
} elseif (($env:DESKTOP_AGENT_INSECURE -ne '1') -and (-not (Test-Path $TokenFile))) {
    $bytes = New-Object 'System.Byte[]' 32
    $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
    $rng.GetBytes($bytes)
    $tok = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
    [System.IO.File]::WriteAllText($TokenFile, $tok)
    & icacls $TokenFile /inheritance:r /grant:r "$($env:USERNAME):(R,W)" *> $null
    Write-Host "[OK] Agent token generated: $tok"
    Write-Host "     Enter it in Elpis (machine token). File: $TokenFile"
}

if ($SetupOnly) {
    Write-Host "[OK] Ready. Double-click run.bat to start the agent."
    exit 0
}

# -- 3. Start the agent ---------------------------------------------------------
$Port = if ($env:DESKTOP_AGENT_PORT) { $env:DESKTOP_AGENT_PORT } else { '8765' }
if ($Background -and (Test-Path $VenvPyw)) {
    Start-Process -FilePath $VenvPyw -ArgumentList "`"$Server`"" -WorkingDirectory $Here
    Write-Host "[OK] Agent started in the background (port $Port)."
} else {
    Write-Host "[OK] Starting the agent (port $Port). Ctrl-C to stop."
    & $VenvPy $Server
}
