# 注册「理赔-初审值守」计划任务：登录后每 10 分钟跑一次（开关在平台工作台「自动初审」卡片，默认关）
# 用法：右键用 PowerShell 运行，或 powershell -ExecutionPolicy Bypass -File .\注册初审值守计划任务.ps1
$vbs = Join-Path $PSScriptRoot '初审-值守.vbs'
schtasks /Create /TN "理赔-初审值守" /SC MINUTE /MO 10 /TR "wscript.exe `"$vbs`"" /F
schtasks /Query /TN "理赔-初审值守"
