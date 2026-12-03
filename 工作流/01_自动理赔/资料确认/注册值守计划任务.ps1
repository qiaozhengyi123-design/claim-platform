# 注册自动付款值守计划任务 claims-autopay-watch：登录后每 1 分钟醒一次（064：没到间隔、没人点「立即跑」就直接退出；实际还是每 5 分钟跑一轮；只在用户登录时跑，ego 需要桌面）
# 任务名用英文（平台按这个名字叫它跑）；旧的中文名任务「理赔-资料确认值守」如果还在就删掉，免得两个一起跑
# 用法：在资料确认目录里右键用 PowerShell 运行，或 powershell -ExecutionPolicy Bypass -File .\注册值守计划任务.ps1
$vbs = Join-Path $PSScriptRoot '资料确认-值守.vbs'
schtasks /Delete /TN "理赔-资料确认值守" /F 2>$null | Out-Null
schtasks /Create /TN "claims-autopay-watch" /SC MINUTE /MO 1 /TR "wscript.exe `"$vbs`"" /F
schtasks /Query /TN "claims-autopay-watch"
