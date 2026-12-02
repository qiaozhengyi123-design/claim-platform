# 注册「理赔-财务机器人」计划任务：每 5 分钟检查一次（机器人自己有单实例心跳保护，已在跑会自己退出）
# 用 MINUTE 而不是 ONLOGON：ONLOGON 类任务在 DSH 沙箱里会被拒（2026-12-02 实测 Access denied）
# 用法：右键用 PowerShell 运行，或 powershell -ExecutionPolicy Bypass -File .\注册财务机器人计划任务.ps1
$vbs = Join-Path $PSScriptRoot '财务机器人.vbs'
schtasks /Create /TN "理赔-财务机器人" /SC MINUTE /MO 5 /TR "wscript.exe `"$vbs`"" /F
schtasks /Run /TN "理赔-财务机器人"
schtasks /Query /TN "理赔-财务机器人"
