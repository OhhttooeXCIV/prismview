@echo off
setlocal
title PrismView Private Server
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo  [ERROR] Node.js was not found in PATH.
  echo  Install Node.js 20+ from https://nodejs.org and try again.
  echo.
  pause
  exit /b 1
)

rem Priority: 1) Dropped folder / CLI arg  2) PRISMVIEW_MEDIA_DIR  3) Google Drive Stream (G:\My Drive\media)  4) Local .\media
set "TARGET_DIR=%~1"
if "%TARGET_DIR%"=="" if not "%PRISMVIEW_MEDIA_DIR%"=="" set "TARGET_DIR=%PRISMVIEW_MEDIA_DIR%"
if "%TARGET_DIR%"=="" if exist "G:\My Drive\media\" set "TARGET_DIR=G:\My Drive\media"
if "%TARGET_DIR%"=="" set "TARGET_DIR=%~dp0media"

if "%PRISMVIEW_PORT%"=="" set "PRISMVIEW_PORT=3131"

echo.
echo  ============================================================
echo   PrismView Private Streaming Server
echo  ============================================================
echo   Media Folder : %TARGET_DIR%
echo   Tip          : Drag any folder onto Start-PrismView.bat
echo                  to stream a different folder!
echo   Stop Server  : Close this window or press Ctrl+C
echo  ============================================================
echo.

rem Open PrismView in your browser shortly after server starts
start "" /b cmd /c "timeout /t 1 /nobreak >nul && start http://localhost:%PRISMVIEW_PORT%"

node "%~dp0server.js" "%TARGET_DIR%"

if errorlevel 1 (
  echo.
  echo  Server exited with an error. Press any key to close...
  pause >nul
) else (
  timeout /t 4 >nul
)
endlocal
