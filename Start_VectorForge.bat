@echo off
title VectorForge — Bulk Smart Vectorization Suite
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
echo Starting VectorForge desktop suite...
call npm.cmd start
