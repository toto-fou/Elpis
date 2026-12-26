@echo off
REM desktop-agent -- easy start (double-click). Hands over to run.ps1 which, on
REM the first run, extracts the embedded Python + creates the venv offline, then
REM starts the agent. Next runs are instant.
REM Optional variable: set DESKTOP_AGENT_PORT=8765
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run.ps1" %*
