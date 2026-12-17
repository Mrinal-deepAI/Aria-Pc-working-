@echo off
setlocal
title ARIA - Real Windows Computer Control Engine
cd /d "%~dp0"

echo ============================================================
echo   ARIA - Thinks with AI. Acts on Windows. Reports the Truth.
echo   Directory: %CD%
echo ============================================================
echo.

REM 1. Verify .venv exists (or create it)
if exist ".venv\Scripts\python.exe" (
    echo [1/4] Python virtual environment verified.
    goto check_deps
)

set "PY_CMD="
where python >nul 2>nul && (
    python --version >nul 2>nul && set "PY_CMD=python"
)
if not defined PY_CMD (
    if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" (
        set "PY_CMD=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
    )
)
if not defined PY_CMD (
    echo [ERROR] Python 3.12+ is not installed or not in PATH.
    pause
    exit /b 1
)
echo [1/4] Creating Python virtual environment...
"%PY_CMD%" -m venv .venv
if %errorlevel% neq 0 (
    echo [ERROR] Failed to create .venv.
    pause
    exit /b 1
)

:check_deps
echo [2/4] Verifying Python dependencies...
".venv\Scripts\python.exe" -c "import fastapi, uvicorn, google.genai, pyautogui, pywinauto, psutil, pyperclip, win32gui, pygetwindow, playwright" >nul 2>nul
if %errorlevel% neq 0 (
    echo Installing Python dependencies from backend\requirements.txt ...
    ".venv\Scripts\python.exe" -m pip install -r backend\requirements.txt
    if %errorlevel% neq 0 (
        echo [ERROR] pip install failed.
        pause
        exit /b 1
    )
)

REM 3. Verify frontend build
if not exist "dist\client\index.html" (
    echo [3/4] Building React frontend...
    call npm.cmd run build
    if %errorlevel% neq 0 (
        echo [ERROR] Frontend build failed.
        pause
        exit /b 1
    )
) else (
    echo [3/4] Frontend build verified.
)

REM 4. Stop any old ARIA process on port 3050, then start windowless Python FastAPI backend (pythonw.exe)
powershell -NoProfile -Command "$c = Get-NetTCPConnection -LocalPort 3050 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 400 }"
echo [4/4] Starting ARIA Python Backend in hidden mode on http://127.0.0.1:3050 ...
start "" /D "%~dp0" ".venv\Scripts\pythonw.exe" -m backend.main

set /a tries=0
:wait_loop
set /a tries+=1
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3050/api/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if %errorlevel% equ 0 goto server_ready
if %tries% geq 25 (
    echo [ERROR] ARIA Python backend did not respond on http://127.0.0.1:3050/api/health
    echo Check the "ARIA Python Backend" terminal window for details.
    pause
    exit /b 1
)
timeout /t 1 /nobreak >nul
goto wait_loop

:server_ready
echo ARIA is online! Launching Google Chrome...
if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" (
    start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" "http://localhost:3050"
) else (
    start "" "http://localhost:3050"
)

echo.
echo ARIA Dashboard: http://localhost:3050
echo Backend is running silently in the background (no taskbar window).
echo Run stop.bat anytime to stop ARIA.
timeout /t 2 /nobreak >nul
