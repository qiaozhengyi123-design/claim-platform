# 注册自动初审值守计划任务 claims-chushen-watch：登录后每 1 分钟醒一次（064：没到间隔、没人点「立即跑」就直接退出；实际还是每 10 分钟跑一轮；开关在平台工作台「自动初审」卡片，默认关）
# 任务名用英文（平台按这个名字叫它跑）；旧的中文名任务「理赔-初审值守」如果还在就删掉，免得两个一起跑
# 用法：右键用 PowerShell 运行，或 powershell -ExecutionPolicy Bypass -File .\注册初审值守计划任务.ps1
$vbs = Join-Path $PSScriptRoot '初审-值守.vbs'
schtasks /Delete /TN "理赔-初审值守" /F 2>$null | Out-Null
schtasks /Create /TN "claims-chushen-watch" /SC MINUTE /MO 1 /TR "wscript.exe `"$vbs`"" /F
schtasks /Query /TN "claims-chushen-watch"
