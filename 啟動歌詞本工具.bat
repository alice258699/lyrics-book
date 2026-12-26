@echo off
chcp 65001 >nul
title Lyrics Book Studio
pushd "%~dp0"

set "NODE_BIN=node"
where node >nul 2>nul
if errorlevel 1 (
    if exist "C:\Program Files\nodejs\node.exe" (
        set "NODE_BIN=C:\Program Files\nodejs\node.exe"
    ) else (
        echo [ERROR] Node.js not found. Please install Node.js LTS from https://nodejs.org/
        pause
        exit /b 1
    )
)

echo Starting Lyrics Book Studio...
echo Open http://localhost:3456 in your browser.
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3456"
"%NODE_BIN%" "%~dp0server.mjs"
if errorlevel 1 (
    echo.
    echo [ERROR] Failed to start server.
)
pause
