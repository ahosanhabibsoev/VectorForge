@echo off
setlocal EnableExtensions
chcp 65001 >nul
title VectorForge — Bulk Smart Vectorization Suite
cd /d "%~dp0"

set "PATH=C:\Program Files\nodejs;%ProgramFiles(x86)%\nodejs;%LOCALAPPDATA%\Programs\nodejs;%PATH%"

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js was not found on this computer.
    echo Please install Node.js 20+ ^(LTS^) from: https://nodejs.org/
    echo After installing Node.js, double-click Start_VectorForge.bat again.
    echo.
    pause
    exit /b 1
)

where npm.cmd >nul 2>nul
if errorlevel 1 (
    echo [ERROR] npm was not found on this computer.
    echo Please reinstall Node.js 20+ ^(LTS^) from: https://nodejs.org/
    echo.
    pause
    exit /b 1
)

set "NEEDS_INSTALL=0"
if not exist "node_modules\" set "NEEDS_INSTALL=1"
if not exist "node_modules\.bin\tsx.cmd" set "NEEDS_INSTALL=1"
if not exist "node_modules\express\" set "NEEDS_INSTALL=1"
if not exist "node_modules\sharp\" set "NEEDS_INSTALL=1"

if "%NEEDS_INSTALL%"=="1" (
    echo First-time setup: installing dependencies...
    echo.
    call npm.cmd install
    if errorlevel 1 (
        echo.
        echo [ERROR] npm install failed. Check your internet connection and try again.
        pause
        exit /b 1
    )
    echo.
)

if not exist "dist\index.html" (
    echo First-time setup: building UI...
    echo.
    call npm.cmd run build
    if errorlevel 1 (
        echo.
        echo [ERROR] Build failed. See the error messages above.
        pause
        exit /b 1
    )
    echo.
)

echo Starting VectorForge desktop suite...
call npm.cmd start
if errorlevel 1 (
    echo.
    echo [ERROR] VectorForge stopped with an error.
    pause
    exit /b 1
)
