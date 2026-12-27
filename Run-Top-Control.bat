@echo off
setlocal
cd /d "%~dp0"
title Top Control

echo Top Control
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or newer is required.
  echo Install it from https://nodejs.org then run this file again.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo npm was not found. Reinstall Node.js from https://nodejs.org and try again.
  pause
  exit /b 1
)

for /f "tokens=1 delims=v." %%A in ('node -v') do set NODE_MAJOR=%%A
node -v
echo.

echo Installing dependencies...
call npm install
if errorlevel 1 goto :fail

echo Building Top Control...
call npm run build
if errorlevel 1 goto :fail

echo Starting Top Control...
call npx electron .
if errorlevel 1 goto :fail
exit /b 0

:fail
echo.
echo Top Control failed to start.
pause
exit /b 1
