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

    # 138：DSH 推了新反馈单（与Claude/反馈单/、与Claude/问题-*），就用「模拟真人操作」叫醒主脑：
    #      wake-claude.ps1 把 Claude 桌面应用调到前面，在输入框粘贴一句话并回车（主脑那个对话要开着）
    # 262 改（用户嫌延迟高）：叫成功后不再冷却 10 分钟——有新反馈下一分钟就叫；
    # 没叫成：一时的（你在动电脑、主脑在回复、输入框有草稿/没找到、没发出去）下一分钟再试，锁屏/窗口没开才等 5 分钟；同一个原因只记一次日志
    # 第一次运行只记下当前提交
    # 测试：在本目录放一个 wake-test.flag，下一分钟发一句测试话
    function Wake-Zhunao([string]$text) {
        $o = (& powershell -NoProfile -ExecutionPolicy Bypass -STA -File (Join-Path $PSScriptRoot 'wake-claude.ps1') -Text $text 2>&1 | Out-String).Trim()
        return $o
    }
    function Fire-Zhunao {
        $st = Join-Path $PSScriptRoot 'fire-state.json'
        $flag = Join-Path $PSScriptRoot 'wake-test.flag'
        try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
        $probe = Join-Path $PSScriptRoot 'wake-probe.flag'
        if (Test-Path $probe) {
            Remove-Item $probe -Force
            (& powershell -NoProfile -ExecutionPolicy Bypass -STA -File (Join-Path $PSScriptRoot 'wake-claude.ps1') -Probe 2>&1 | Out-String) | Set-Content (Join-Path $PSScriptRoot 'wake-probe.txt') -Encoding UTF8
            return
        }
        if (Test-Path $flag) {
            $o = Wake-Zhunao '（relay 叫醒测试）看下git有没有反馈'
            if ($o -notmatch 'BUSY') { Remove-Item $flag -Force; L ('叫醒测试：' + $o) }
            return
        }
        try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
        $head = G rev-parse HEAD
        $s = $null; try { $s = Get-Content $st -Raw -Encoding UTF8 | ConvertFrom-Json } catch {}
        if (-not $s -or -not $s.seen) { @{ seen = $head; firedAt = '' } | ConvertTo-Json | Set-Content $st -Encoding UTF8; return }
        if ($s.seen -eq $head) { return }
        if ($s.retryAt -and (Get-Date) -lt [datetime]$s.retryAt) { return }
        $names = G -c core.quotepath=false log --author='Local Agent' --name-only --pretty=format: ($s.seen + '..' + $head)
        $hits = @($names -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^与Claude/(反馈单/(?!夜跑-)|问题-)' } | Sort-Object -Unique)
        if (-not $hits.Count) { @{ seen = $head; firedAt = [string]$s.firedAt } | ConvertTo-Json | Set-Content $st -Encoding UTF8; return }
        if ($s.firedAt -and ((Get-Date) - [datetime]$s.firedAt).TotalSeconds -lt 50) { return }   # 刚叫过（同一分钟里别叫两次）
        $o = Wake-Zhunao ('看下git有没有反馈（relay 自动发：DSH 新反馈 ' + (($hits | ForEach-Object { Split-Path $_ -Leaf }) -join '、') + '）')
        if ($o -match '^SENT') { @{ seen = $head; firedAt = (Get-Date -Format s) } | ConvertTo-Json | Set-Content $st -Encoding UTF8; L ('已叫醒主脑：' + ($hits -join '；')); return }
        $why = ($o -split '\s')[0]
        $wait = if ($why -match '^(LOCKED|NO_WINDOW)$') { 5 } else { 1 }
        if ($why -ne [string]$s.lastFail) { L ('叫醒主脑没成（' + $wait + ' 分钟后再试）：' + $o) }
        @{ seen = $s.seen; firedAt = [string]$s.firedAt; retryAt = (Get-Date).AddMinutes($wait).AddSeconds(-10).ToString('s'); lastFail = $why } | ConvertTo-Json | Set-Content $st -Encoding UTF8
    }
    # 313：主脑要从别的（私有）仓库拿文件——放 fetch.txt（第一行 仓库地址，第二行 桌面上的目录名）→ 这里 clone 或 pull 到 桌面\目录名，
    #      主脑再用设备桥从桌面读（桌面是连着的目录）；内容 DELETE 目录名 → 删掉那个目录。结果写 fetch-status.txt
    $fetch = Join-Path $PSScriptRoot 'fetch.txt'
    if (Test-Path $fetch) {
        $fl = @(Get-Content $fetch -Encoding UTF8 | ForEach-Object { $_.Trim() } | Where-Object { $_ })
        $fs = Join-Path $PSScriptRoot 'fetch-status.txt'
        try {
            if ($fl[0] -match '^DELETE\s+([\w\-]+)$') {
                $d = Join-Path 'C:\Users\Administrator\Desktop' $Matches[1]
                if (Test-Path $d) { Remove-Item $d -Recurse -Force }
                Set-Content $fs ('DELETED ' + $d + ' ' + (Get-Date -Format s)) -Encoding UTF8
            } elseif ($fl.Count -ge 2 -and $fl[0] -match '^https://github\.com/[\w\-]+/[\w\-\.]+$' -and $fl[1] -match '^[\w\-]+$') {
                $d = Join-Path 'C:\Users\Administrator\Desktop' $fl[1]
                if (Test-Path (Join-Path $d '.git')) { $o = (& $git -C $d pull -q 2>&1 | Out-String).Trim() } else { $o = (& $git clone -q $fl[0] $d 2>&1 | Out-String).Trim() }
                # 365：设备桥单个文件上限 400MB，拉下来的包太大就拆成 200MB 一个
                if (Get-ChildItem -LiteralPath (Join-Path $d '.git\objects\pack') -Filter '*.pack' | Where-Object { $_.Length -gt 350MB }) { $null = (& $git -C $d repack -a -d -q --max-pack-size=200m 2>&1 | Out-String) }
                $h = (& $git -C $d rev-parse --short HEAD 2>&1 | Out-String).Trim()
                Set-Content $fs ('code=' + $LASTEXITCODE + ' head=' + $h + ' at=' + (Get-Date -Format s) + ' ' + $o) -Encoding UTF8
            } else { Set-Content $fs ('BAD fetch.txt ' + (Get-Date -Format s)) -Encoding UTF8 }
        } catch { Set-Content $fs ('ERR ' + $_.Exception.Message) -Encoding UTF8 }
        Remove-Item $fetch -Force
    }
    $dirty = G status --porcelain
    if (Test-Path $marker) {
        Start-Sleep -Seconds 3   # 等主脑最后几个文件落盘
        $null = G add -A
        $staged = G diff --cached --name-only
        if ($staged) {
            $c = G commit -q -F $marker
            if ($code -ne 0) { L ('提交失败：' + $c); S @{ ok = $false; step = 'commit'; error = $c }; exit 1 }
        }
        # 160：当前状态.md / 变更日志 两头都往末尾加行，rebase 常冲突（12-09 主脑 160 卡住）→ 这两个文件用 union 合并（两边的行都留），规则在同目录 attributes
        $p = G -c ('core.attributesFile=' + (Join-Path $PSScriptRoot 'attributes')) pull --rebase origin master
        if ($code -ne 0) { $null = G rebase --abort; L ('拉取冲突，没推：' + $p); S @{ ok = $false; step = 'pull'; error = $p }; exit 1 }
        $r = G push origin HEAD:master
        if ($code -ne 0) { L ('推送失败：' + $r); S @{ ok = $false; step = 'push'; error = $r }; exit 1 }
        $h = G rev-parse --short HEAD
        Remove-Item $marker -Force
        L ('已推送 ' + $h + '：' + ($staged -split "`n").Count + ' 个文件')
        S @{ ok = $true; step = 'pushed'; commit = $h; files = @($staged -split "`n") }
    } elseif (-not $dirty) {
        $null = G pull -q --ff-only origin master
        if ($code -ne 0) { L '拉取失败（--ff-only）' } else { Fire-Zhunao }
    }
} catch { L ('出错：' + $_.Exception.Message) }
finally { Remove-Item $lock -Force -ErrorAction SilentlyContinue }
