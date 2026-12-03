# 注册 git 通道计划任务 claims-git-channel：每 1 分钟跑一次 git-channel.vbs（隐藏窗口）
# 用法：powershell -ExecutionPolicy Bypass -File .\注册git通道计划任务.ps1
# 停用：schtasks /Change /TN claims-git-channel /DISABLE    删除：schtasks /Delete /TN claims-git-channel /F
$vbs = Join-Path $PSScriptRoot 'git-channel.vbs'
schtasks /Create /TN "claims-git-channel" /SC MINUTE /MO 1 /TR "wscript.exe `"$vbs`"" /F
schtasks /Query /TN "claims-git-channel"
