@echo off
rem Double-click to run Voice Studio; the work is done in start.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
if errorlevel 1 pause
