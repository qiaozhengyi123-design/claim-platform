# 越南电脑中转推送（083）：主脑没有 GitHub 写权限，把改动写进本机仓库，再放一个 .zhunao-push.txt（内容=提交说明）
# 计划任务 zhunao-relay 每分钟跑一次：
#   有 .zhunao-push.txt → 提交所有改动 → 拉一下（rebase）→ 推到 master → 删掉标记
#   没有标记、仓库也没改动 → 只拉最新（让主脑写文件时基于最新版本）
#   没有标记但有改动 → 主脑正在写，什么都不做
# 状态写 relay-status.json（主脑读它确认推成功没），日志写 relay-log.txt，都在本脚本同目录
$ErrorActionPreference = 'Continue'
$repo   = 'C:\Users\Administrator\claim-platform'
$marker = Join-Path $repo '.zhunao-push.txt'
$log    = Join-Path $PSScriptRoot 'relay-log.txt'
$status = Join-Path $PSScriptRoot 'relay-status.json'
$lock   = Join-Path $PSScriptRoot 'relay.lock'
function L($m) { try { Add-Content $log ('[' + (Get-Date -Format 'MM-dd HH:mm:ss') + '] ' + $m) -Encoding UTF8 } catch {} }
function S($o) { $o.at = (Get-Date -Format s); $o | ConvertTo-Json | Set-Content $status -Encoding UTF8 }

if ((Test-Path $lock) -and ((Get-Date) - (Get-Item $lock).LastWriteTime).TotalMinutes -lt 10) { exit 0 }
Set-Content $lock $PID
try {
    $git = (Get-Command git.exe -ErrorAction SilentlyContinue).Source
    if (-not $git) { $git = @('C:\Program Files\Git\cmd\git.exe', "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1 }
    if (-not $git) { L '找不到 git'; exit 1 }
    function G { $out = & $git -C $repo @args 2>&1; $script:code = $LASTEXITCODE; ($out | Out-String).Trim() }

    # 标记文件永远不进仓库
    $ex = Join-Path $repo '.git\info\exclude'
    if (-not (Select-String -Path $ex -SimpleMatch '.zhunao-push.txt' -Quiet -ErrorAction SilentlyContinue)) { Add-Content $ex '.zhunao-push.txt' }

    $dirty = G status --porcelain
    if (Test-Path $marker) {
        Start-Sleep -Seconds 3   # 等主脑最后几个文件落盘
        $null = G add -A
        $staged = G diff --cached --name-only
        if ($staged) {
            $c = G commit -q -F $marker
            if ($code -ne 0) { L ('提交失败：' + $c); S @{ ok = $false; step = 'commit'; error = $c }; exit 1 }
        }
        $p = G pull --rebase origin master
        if ($code -ne 0) { $null = G rebase --abort; L ('拉取冲突，没推：' + $p); S @{ ok = $false; step = 'pull'; error = $p }; exit 1 }
        $r = G push origin HEAD:master
        if ($code -ne 0) { L ('推送失败：' + $r); S @{ ok = $false; step = 'push'; error = $r }; exit 1 }
        $h = G rev-parse --short HEAD
        Remove-Item $marker -Force
        L ('已推送 ' + $h + '：' + ($staged -split "`n").Count + ' 个文件')
        S @{ ok = $true; step = 'pushed'; commit = $h; files = @($staged -split "`n") }
    } elseif (-not $dirty) {
        $null = G pull -q --ff-only origin master
        if ($code -ne 0) { L '拉取失败（--ff-only）' }
    }
} catch { L ('出错：' + $_.Exception.Message) }
finally { Remove-Item $lock -Force -ErrorAction SilentlyContinue }
