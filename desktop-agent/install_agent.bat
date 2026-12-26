@echo off
REM desktop-agent -- installer (double-click). Goes through -ExecutionPolicy Bypass
REM to avoid the blocking of unsigned .ps1 files: on a machine set to Restricted /
REM AllSigned / RemoteSigned (Windows default), running install_agent.ps1 by hand
REM fails "even as admin". This wrapper bypasses the policy for THIS run only
REM (nothing permanent is changed on the machine).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install_agent.ps1" %*
echo.
pause
