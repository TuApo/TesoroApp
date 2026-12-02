@echo off
title Estado del agente de huella
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0estado.ps1"
pause
