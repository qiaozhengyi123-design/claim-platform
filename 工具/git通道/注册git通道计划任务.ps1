# 注册 git 通道计划任务 claims-git-channel：每 1 分钟跑一次 git-channel.vbs（隐藏窗口）
# 用法：powershell -ExecutionPolicy Bypass -File .\注册git通道计划任务.ps1
# 停用：schtasks /Change /TN claims-git-channel /DISABLE    删除：schtasks /Delete /TN claims-git-channel /F
$vbs = Join-Path $PSScriptRoot 'git-channel.vbs'
schtasks /Create /TN "claims-git-channel" /SC MINUTE /MO 1 /TR "wscript.exe `"$vbs`"" /F
schtasks /Query /TN "claims-git-channel"
schtasks /Run /TN "claims-git-channel" | Out-Null   # 装完马上跑一次，不用等一分钟
Write-Host '装好了：git 通道每分钟拉一次，新任务单交给本机，做完飞书发给乔正一。日志在 数据\git通道日志.txt'
