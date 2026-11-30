@echo off
chcp 65001 >nul
"%~dp0..\..\程序\node.exe" "%~dpn0.cjs"
set "review_status=%errorlevel%"
if /i not "%~1"=="--check" pause
exit /b %review_status%
