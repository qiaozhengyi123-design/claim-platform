@echo off
chcp 936 >nul
rem 公司电脑 git 通道一次性安装：放在仓库根目录（和 server.js 同一层）双击
cd /d "%~dp0"
if not exist "server.js" if exist "..\..\server.js" cd /d "%~dp0..\.."
if not exist "server.js" (
  echo 没找到 server.js：请把这个文件放到仓库根目录（和 server.js 同一层）再双击
  pause
  exit /b 1
)
echo == 拉最新代码
git pull --rebase --autostash origin master
echo == 注册计划任务 claims-git-channel（每分钟一次）
powershell -NoProfile -ExecutionPolicy Bypass -File "工具\git通道\注册git通道计划任务.ps1"
pause
