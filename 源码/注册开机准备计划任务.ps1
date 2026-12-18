# 注册「开机准备」：往当前用户的「启动」文件夹放一个快捷方式 → wscript.exe 跑 开机准备.vbs（隐藏窗口）。
# 注：schtasks /SC ONLOGON 建计划任务要管理员权限（2026-12-18 试了：Access is denied），所以走启动文件夹（和 理赔-台账收件员 一样）。
$Root = Split-Path $PSScriptRoot -Parent
$vbs = Join-Path $PSScriptRoot '开机准备.vbs'
$lnkPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\理赔-开机准备.lnk'
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut($lnkPath)
$lnk.TargetPath = 'wscript.exe'
$lnk.Arguments = '"' + $vbs + '"'
$lnk.WorkingDirectory = $PSScriptRoot
$lnk.WindowStyle = 7
$lnk.Description = '开机登录后：起平台/ego、预热各模块空间、叫起财务机器人、触发首轮'
$lnk.Save()
Write-Output ('已放启动快捷方式：' + $lnkPath)
