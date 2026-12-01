# 注册「理赔-财务机器人」计划任务：登录时自动启动财务机器人（常驻，隐藏窗口），并马上启动一次
# 用法：右键用 PowerShell 运行，或 powershell -ExecutionPolicy Bypass -File .\注册财务机器人计划任务.ps1
$vbs = Join-Path $PSScriptRoot '财务机器人.vbs'
schtasks /Create /TN "理赔-财务机器人" /SC ONLOGON /TR "wscript.exe `"$vbs`"" /F
schtasks /Run /TN "理赔-财务机器人"
schtasks /Query /TN "理赔-财务机器人"
