@echo off
setlocal
title Las Pinas 3D Sandbox
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found on PATH. Install Node.js 20 or newer from https://nodejs.org/ and try again.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo npm was not found on PATH. Reinstall Node.js with npm and try again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies with npm install...
  call npm install
  if errorlevel 1 (
    echo npm install failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

echo Starting Las Pinas 3D Sandbox on http://127.0.0.1:3012/
echo Controls: Drag Pan ^| Right-Drag Orbit ^| F Free-Fly ^| 1-6 Landmarks ^| T Telemetry ^| Close window or Ctrl+C to stop
start "" /min cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:3012/"
call npm run dev
endlocal
