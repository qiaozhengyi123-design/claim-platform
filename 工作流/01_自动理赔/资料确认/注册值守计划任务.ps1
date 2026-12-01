# 注册「理赔-资料确认值守」计划任务：登录后每 5 分钟跑一次（只在用户登录时跑，ego 需要桌面）
# 用法：在资料确认目录里右键用 PowerShell 运行，或 powershell -ExecutionPolicy Bypass -File .\注册值守计划任务.ps1
$vbs = Join-Path $PSScriptRoot '资料确认-值守.vbs'
schtasks /Create /TN "理赔-资料确认值守" /SC MINUTE /MO 5 /TR "wscript.exe `"$vbs`"" /F
schtasks /Query /TN "理赔-资料确认值守"
