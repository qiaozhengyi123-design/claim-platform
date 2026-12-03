# git 通道（062）：让 CC 和 DSH 通过 Git 自动来回，不用用户传话
# 计划任务 claims-git-channel 每 1 分钟跑一次（注册脚本在同目录）。每次做四件事：
#   ① 拉 Git：后台 DSH 正在干活时不拉，免得把它手里的文件换掉
#   ② 有没处理过的新任务单（与Claude\任务单\*.json）→ 发到平台「本地 Agent」，平台马上叫起后台 DSH 按单执行
#   ③ 本机有没推上去的提交 → 补推（DSH 提交了但推失败的情况）
#   ④ server.js 比后台服务新、且后台 DSH 空闲 → 重启后台服务让改动生效（窗口不关，刷新一下就行）
# 状态记在 数据\git通道.json，日志在 数据\git通道日志.txt
$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Data = Join-Path $Root '数据'
$StateFile = Join-Path $Data 'git通道.json'
$LogFile = Join-Path $Data 'git通道日志.txt'
$TaskDir = Join-Path $Root '与Claude\任务单'
$FeedDir = Join-Path $Root '与Claude\反馈单'
$Inbox = Join-Path $Root '与Claude\平台消息'
$Port = 8772
$Url = "http://127.0.0.1:$Port"
New-Item -ItemType Directory -Force -Path $Data | Out-Null

function L($m) {
    try {
        Add-Content $LogFile ('[' + (Get-Date -Format 'MM-dd HH:mm:ss') + '] ' + $m) -Encoding UTF8
        if ((Get-Item $LogFile).Length -gt 2MB) { $t = Get-Content $LogFile -Encoding UTF8 -Tail 3000; Set-Content $LogFile $t -Encoding UTF8 }
    } catch {}
}

# 同一时间只跑一份（上一轮还没完就跳过）
$lock = Join-Path $Data 'git通道.lock'
if ((Test-Path $lock) -and ((Get-Date) - (Get-Item $lock).LastWriteTime).TotalMinutes -lt 10) { exit 0 }
Set-Content $lock $PID

try {
    $git = (Get-Command git.exe -ErrorAction SilentlyContinue).Source
    if (-not $git) { $git = @('C:\Program Files\Git\cmd\git.exe', "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1 }
    if (-not $git) { L '找不到 git.exe'; exit 1 }
    function G { $out = & $git -C $Root @args 2>&1; $script:gitCode = $LASTEXITCODE; return ($out | Out-String).Trim() }

    $state = @{ handled = @(); restartedFor = 0 }
    if (Test-Path $StateFile) { try { $j = Get-Content $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json; $state.handled = @($j.handled); $state.restartedFor = [int64]$j.restartedFor } catch {} }
    function Save { $state | ConvertTo-Json -Depth 3 | Set-Content $StateFile -Encoding UTF8 }

    # 后台 DSH 忙不忙：平台消息里有还没回复的就算忙
    function RelayBusy {
        if (-not (Test-Path $Inbox)) { return $false }
        foreach ($f in Get-ChildItem $Inbox -Filter 'P*.json' | Where-Object { $_.Name -match '^P\d+\.json$' }) {
            if (-not (Test-Path (Join-Path $Inbox ($f.BaseName + '-回复.json')))) { return $true }
        }
        return $false
    }
    function Up { try { $c = New-Object Net.Sockets.TcpClient; $ok = $c.ConnectAsync('127.0.0.1', $Port).Wait(800) -and $c.Connected; $c.Close(); $ok } catch { $false } }

    # 第一次跑：062 及以前的任务单算处理过（都是人工交接做完的），063 起自动接
    if (-not (Test-Path $StateFile)) {
        $state.handled = @(Get-ChildItem $TaskDir -Filter '*.json' | Where-Object { $_.Name -lt '063' } | ForEach-Object { $_.Name })
        Save
        L ('第一次运行：现有 ' + $state.handled.Count + ' 个任务单记为已处理')
    }

    $busy = RelayBusy

    # ① 拉 Git
    if (-not $busy) {
        $null = G fetch --quiet origin
        $behind = G rev-list --count HEAD..origin/master
        if ($gitCode -eq 0 -and [int]$behind -gt 0) {
            $r = G pull --rebase --autostash origin master
            if ($gitCode -ne 0) { L ('拉取失败，已放弃这次拉取：' + $r); $null = G rebase --abort }
            else { L ('拉到 ' + $behind + ' 个新提交') }
        }
    }

    # ② 新任务单 → 平台本地 Agent → 后台 DSH（后台 DSH 忙着就下一分钟再说）
    $new = @(); if (-not $busy) { $new = @(Get-ChildItem $TaskDir -Filter '*.json' | Sort-Object Name | Where-Object { $state.handled -notcontains $_.Name }) }
    foreach ($t in $new) {
        $num = ($t.Name -split '-')[0]
        if (@(Get-ChildItem $FeedDir -Filter ($num + '-*.json') -ErrorAction SilentlyContinue).Count) { $state.handled += $t.Name; Save; continue }   # 已经有反馈了
        if (-not (Up)) { L ('平台没开，任务单 ' + $t.Name + ' 等平台开了再发'); break }
        $text = "【CC 通过 Git 下发的任务单，自动转来】请按 与Claude\任务单\$($t.Name) 执行。`n" +
                "规则：这是 CC 下的单，按单直接做，不用再问用户（付款、给同事发消息、内网点提交/保存这类撤不回的事除外，这些只在反馈里问）。`n" +
                "单里有「先做：git am」的，补丁文件在 与Claude\补丁\ 下。做完把结果写进 与Claude\反馈单\$num-<名称>.json（只写立案号尾号、字段名、对错，不写客户姓名证件），commit + push。`n" +
                "动了 server.js 不用你重启平台，git 通道会在你忙完后自动重启后台服务。"
        try {
            $body = @{ text = $text; view = 'git通道' } | ConvertTo-Json -Compress
            $resp = Invoke-RestMethod "$Url/api/dsh/inbox" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 15
            if ($resp.ok) { $state.handled += $t.Name; Save; L ('任务单 ' + $t.Name + ' 已发给后台 DSH（' + $resp.id + '）'); $busy = $true }
            else { L ('发任务单 ' + $t.Name + ' 失败：' + ($resp | ConvertTo-Json -Compress)) }
        } catch { L ('发任务单 ' + $t.Name + ' 出错：' + $_.Exception.Message) }
        break   # 一次只发一张，后台 DSH 一次只处理一条
    }

    # ③ 补推
    if (-not $busy) {
        $ahead = G rev-list --count origin/master..HEAD
        if ($gitCode -eq 0 -and [int]$ahead -gt 0) {
            $r = G push origin HEAD:master
            if ($gitCode -eq 0) { L ('补推了 ' + $ahead + ' 个提交') } else { L ('补推失败：' + $r) }
        }
    }

    # ④ server.js 改过 → 后台空闲时重启后台服务（只重启 node 服务，不动窗口）
    if (-not $busy -and (Up)) {
        $server = Join-Path $Root 'server.js'
        $mtime = [DateTimeOffset]::new((Get-Item $server).LastWriteTimeUtc).ToUnixTimeMilliseconds()
        $h = $null; try { $h = Invoke-RestMethod "$Url/api/health" -TimeoutSec 10 } catch {}
        if ($h -and $h.startedAt -and $mtime -gt [int64]$h.startedAt -and $state.restartedFor -ne $mtime) {
            $state.restartedFor = $mtime; Save
            $chk = $null
            $node = @((Join-Path $Root '程序\node.exe'), 'C:\Program Files\nodejs\node.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1
            if ($node) { $chk = & $node --check $server 2>&1 | Out-String }
            if ($node -and $LASTEXITCODE -ne 0) { L ('server.js 语法检查没过，不重启：' + $chk.Trim()) }
            elseif ($node) {
                L 'server.js 比后台服务新，重启后台服务'
                $pids = (netstat -ano | Select-String 'LISTENING' | Select-String ":$Port\s") | ForEach-Object { ($_ -split '\s+')[-1] } | Sort-Object -Unique
                foreach ($p in $pids) { if ($p -match '^\d+$' -and $p -ne '0') { taskkill /F /PID $p | Out-Null } }
                for ($i = 0; $i -lt 40 -and (Up); $i++) { Start-Sleep -Milliseconds 250 }
                $log = Join-Path $Data '启动日志.txt'
                Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "`"`"$node`" `"$server`" >> `"$log`" 2>&1`"" -WorkingDirectory $Root -WindowStyle Hidden
                for ($i = 0; $i -lt 120 -and -not (Up); $i++) { Start-Sleep -Milliseconds 500 }
                if (Up) { L '后台服务已重启' } else { L '后台服务 60 秒没起来，看 数据\启动日志.txt' }
            }
        }
    }
} catch {
    L ('出错：' + $_.Exception.Message)
} finally {
    Remove-Item $lock -Force -ErrorAction SilentlyContinue
}
