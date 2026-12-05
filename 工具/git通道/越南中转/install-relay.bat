@echo off
rem Install scheduled task zhunao-relay: runs relay.vbs every minute (hidden)
schtasks /Create /TN "zhunao-relay" /SC MINUTE /MO 1 /TR "wscript.exe \"%~dp0relay.vbs\"" /F
schtasks /Run /TN "zhunao-relay"
echo.
echo Done. Log: %~dp0relay-log.txt
pause
