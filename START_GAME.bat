@echo off
title Rail Rush - AJ vs. the Peasant
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher\start_server.ps1"
if errorlevel 1 pause
