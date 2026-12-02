@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "注册财务机器人计划任务.ps1"
echo.
pause
