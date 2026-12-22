@echo off
setlocal
cd /d "%~dp0"

set PORT=3050
netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul 2>&1
if errorlevel 1 (
    start "AppLauncher Admin Server" /min cmd /c "set PORT=%PORT% && node server.js"
    timeout /t 1 /nobreak >nul
)

start "" "http://127.0.0.1:%PORT%/admin"
endlocal
