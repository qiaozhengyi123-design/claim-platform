# git 通道（062，083 改名）：让主脑（云端 Claude）和本机（公司电脑上的 Claude Code）通过 Git 自动来回，不用用户传话
# 计划任务 claims-git-channel 每 1 分钟跑一次（注册脚本在同目录）。每次做四件事：
#   ① 拉 Git：本机正在干活时不拉，免得把它手里的文件换掉
#   （155：顺序是 ① → ④ → ⑤ → ② → ③，先重启平台/同步脚本，再起 DSH）
#   ② 有没处理过的新任务单（与Claude\任务单\*.json）→ 发到平台「本地 Agent」，平台马上叫起本机按单执行；本机做完平台用机器人把结果发给乔正一（只发他一个人）
#   ③ 本机有没推上去的提交 → 补推（本机提交了但推失败的情况）
#   ④ server.js 比后台服务新、且本机空闲 → 重启后台服务让改动生效（窗口不关，刷新一下就行）
#   ⑤ 092：拉下来的 07 初审脚本有改动 → 本机空闲、值守没在跑时同步到初审运行目录（090 那次漏同步，值守跑了一天旧规则）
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

    $state = @{ handled = @(); restartedFor = 0; pendingSync = @(); notified = @(); sentTask = ''; sentAt = '' }
    if (Test-Path $StateFile) { try { $j = Get-Content $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json; $state.handled = @($j.handled); $state.restartedFor = [int64]$j.restartedFor; $state.pendingSync = @($j.pendingSync | Where-Object { $_ }); $state.notified = @($j.notified | Where-Object { $_ }); $state.sentTask = [string]$j.sentTask; $state.sentAt = [string]$j.sentAt } catch {} }
    function Save { $state | ConvertTo-Json -Depth 3 | Set-Content $StateFile -Encoding UTF8 }

    # 092：07 初审脚本在仓库里的位置和运行目录（值守/一键实际跑的是运行目录那份）
    $SrcDir = Join-Path $Root '工作流\01_自动理赔\07初审\脚本'
    $RunDir = 'C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比'
    function ScriptHashes { $h = @{}; if (Test-Path $SrcDir) { foreach ($f in Get-ChildItem $SrcDir -File) { $h[$f.Name] = (Get-FileHash $f.FullName -Algorithm MD5).Hash } }; return $h }

    # 本机忙不忙：平台消息里有还没回复的就算忙
    function RelayBusy {
        if (-not (Test-Path $Inbox)) { return $false }
        foreach ($f in Get-ChildItem $Inbox -Filter 'P*.json' | Where-Object { $_.Name -match '^P\d+\.json$' }) {
            if (-not (Test-Path (Join-Path $Inbox ($f.BaseName + '-回复.json')))) { return $true }
        }
        return $false
    }
    function Up { try { $c = New-Object Net.Sockets.TcpClient; $ok = $c.ConnectAsync('127.0.0.1', $Port).Wait(800) -and $c.Connected; $c.Close(); $ok } catch { $false } }

    # 第一次跑：082 及以前的任务单算处理过（都是人工交接做完的），083 起自动接（083 补：以前写 063，没装过通道的电脑会把 063–075 老单重发一遍）
    if (-not (Test-Path $StateFile)) {
        $state.handled = @(Get-ChildItem $TaskDir -Filter '*.json' | Where-Object { $_.Name -lt '083' } | ForEach-Object { $_.Name })
        Save
        L ('第一次运行：现有 ' + $state.handled.Count + ' 个任务单记为已处理')
    }

    # 083：状态文件是老的（062 装的）也一样，083 以前没记的一律补记为已处理，不重发老单
    $old = @(Get-ChildItem $TaskDir -Filter '*.json' | Where-Object { $_.Name -lt '083' -and $state.handled -notcontains $_.Name } | ForEach-Object { $_.Name })
    if ($old.Count) { $state.handled += $old; Save; L ('补记 ' + $old.Count + ' 个 083 以前的老任务单为已处理') }

    $busy = RelayBusy

    # 150：DSH 正在做上一张任务单（数据\git通道-DSH.lock 还在、没过 35 分钟）就当成忙，这分钟不拉不推不重启，免得动它手里的文件
    $dshLock = Join-Path $Data 'git通道-DSH.lock'
    if (Test-Path $dshLock) {
        $lockAge = (Get-Date) - (Get-Item $dshLock).LastWriteTime
        if ($lockAge.TotalMinutes -lt 35) { $busy = $true }
        else { Remove-Item $dshLock -Force -ErrorAction SilentlyContinue; L '清掉超过 35 分钟的旧 DSH 锁' }
    }
    # 160：上一张发进 DSH 桌面对话的单还没反馈、没过 40 分钟 → 当忙（不拉不推不重启、不发下一张），免得动 DSH 手里的文件
    if ($state.sentTask) {
        $sn = ([string]$state.sentTask -split '-')[0]
        $sentDone = @(Get-ChildItem $FeedDir -Filter ($sn + '-*.json') -ErrorAction SilentlyContinue).Count -gt 0
        $sentAge = 999; try { $sentAge = ((Get-Date) - [datetime]$state.sentAt).TotalMinutes } catch {}
        if (-not $sentDone -and $sentAge -lt 40) { $busy = $true }
    }

    # ① 拉 Git
    if (-not $busy) {
        $null = G fetch --quiet origin
        $behind = G rev-list --count HEAD..origin/master
        if ($gitCode -eq 0 -and [int]$behind -gt 0) {
            $h0 = ScriptHashes
            $r = G pull --rebase --autostash origin master
            if ($gitCode -ne 0) { L ('拉取失败，已放弃这次拉取：' + $r); $null = G rebase --abort }
            else {
                L ('拉到 ' + $behind + ' 个新提交')
                $h1 = ScriptHashes
                $changed = @($h1.Keys | Where-Object { $h0[$_] -ne $h1[$_] })
                if ($changed.Count) { $state.pendingSync = @(@($state.pendingSync) + $changed | Sort-Object -Unique); Save; L ('07 初审脚本有改动，待同步到运行目录：' + ($changed -join '、')) }
            }
        }
    }

    # 155：④⑤ 挪到 ② 前面——先让新 server.js / 07 初审脚本生效，再起 DSH 做单（原来 ② 先起 DSH、锁住后 ④ 跳过，单子里看到的永远是上一版平台，153/154 都卡在这）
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

    # ⑤ 092：同步 07 初审脚本到运行目录——本机空闲、值守锁不在（或超 90 分钟残留）才动；旧文件先备份到 运行目录\_同步备份\
    if (-not $busy -and @($state.pendingSync).Count -and (Test-Path $RunDir)) {
        $wl = Join-Path $env:TEMP 'chushen-watch.lock'
        $watching = (Test-Path $wl) -and (((Get-Date) - (Get-Item $wl).LastWriteTime).TotalMinutes -lt 90)
        if (-not $watching) {
            $bak = Join-Path $RunDir ('_同步备份\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
            $done = @()
            foreach ($n in @($state.pendingSync)) {
                $src = Join-Path $SrcDir $n; $dst = Join-Path $RunDir $n
                try {
                    if (Test-Path $src) {
                        if (Test-Path $dst) { New-Item -ItemType Directory -Force -Path $bak | Out-Null; Copy-Item $dst (Join-Path $bak $n) -Force -ErrorAction Stop }
                        Copy-Item $src $dst -Force -ErrorAction Stop
                    }
                    $done += $n
                } catch { L ('同步 ' + $n + ' 到运行目录失败：' + $_.Exception.Message) }
            }
            if ($done.Count) {
                $state.pendingSync = @(@($state.pendingSync) | Where-Object { $done -notcontains $_ }); Save
                L ('已同步到初审运行目录：' + ($done -join '、') + '（旧版备份在 ' + $bak + '）')
            }
        }
    }
    # ② 新任务单 → 给用户指定的那个 DSH 桌面对话发一句「做 XX」（160，用户 12-09：用命令行激活指定的对话、静默、不走图形界面）
    #    notify-dsh.ps1（DSH 160 写）走 DSH 桌面版自己的本地接口往那个对话追加一条用户消息，桌面版在窗口里接着干、用户看得见。
    #    数据\git通道-DSH会话.json：sessionId = 指定对话，auto = true 才发。上一张发出去的还没反馈、没过 40 分钟，就不发下一张
    $sessFile = Join-Path $Data 'git通道-DSH会话.json'
    $auto = $false; try { $auto = [bool]((Get-Content $sessFile -Raw -Encoding UTF8 | ConvertFrom-Json).auto) } catch {}
    $notify = Join-Path $PSScriptRoot 'notify-dsh.ps1'
    $new = @(); if (-not $busy) { $new = @(Get-ChildItem $TaskDir -Filter '*.json' | Sort-Object Name | Where-Object { $state.handled -notcontains $_.Name }) }
    foreach ($t in $new) {
        $num = ($t.Name -split '-')[0]
        if (@(Get-ChildItem $FeedDir -Filter ($num + '-*.json') -ErrorAction SilentlyContinue).Count) { $state.handled += $t.Name; Save; continue }   # 已经有反馈了
        if (-not $auto) {
            if (@($state.notified) -notcontains $t.Name) {
                $state.notified = @(@($state.notified) + $t.Name); Save
                L ('新任务单 ' + $t.Name + ' 已拉到；自动发没开（auto 不是 true），等用户在对话里叫')
            }
            break
        }
        if (-not (Test-Path $notify)) {
            # 还没有 notify-dsh.ps1：退回 159 的办法——命令行 headless --session-id 写进指定对话（桌面版刷新才看到），跑完 run-dsh-task.ps1 自己删锁
            Set-Content $dshLock ($PID.ToString() + ' ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) -Encoding UTF8
            $arg = '-NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $PSScriptRoot 'run-dsh-task.ps1') + '" -TaskName "' + $t.Name + '"'
            Start-Process -FilePath 'powershell.exe' -ArgumentList $arg -WindowStyle Hidden
            $state.handled += $t.Name; Save
            L ('任务单 ' + $t.Name + ' 已用命令行写进指定的 DSH 对话（headless --session-id，桌面版刷新可见）')
            break
        }
        $r = (& powershell -NoProfile -ExecutionPolicy Bypass -File $notify -TaskName $t.Name 2>&1 | Out-String).Trim()
        if ($LASTEXITCODE -eq 0) {
            $state.handled += $t.Name; $state.sentTask = $t.Name; $state.sentAt = (Get-Date -Format s); Save
            L ('任务单 ' + $t.Name + ' 已发进指定的 DSH 对话：' + $r)
        } else { L ('任务单 ' + $t.Name + ' 发进 DSH 对话没成，下一分钟再试：' + $r) }
        break   # 一次只发一张
    }

    # ③ 补推
    if (-not $busy) {
        # 085：本机写好反馈单却没能 commit（Bash 被挡之类）→ 通道替它提交；只提交这几处交接文件，别的不碰
        $hand = @('与Claude/反馈单', '与Claude/交付快照.json', '当前状态.md', '项目总览与变更日志.md')
        $dirty = G status --porcelain -- @hand
        if ($gitCode -eq 0 -and $dirty) {
            G add -- @hand | Out-Null
            $r = G '-c' 'user.name=Local Agent' '-c' 'user.email=agent@local' 'commit' '-m' '本机反馈（git 通道代提交：本机自己没提交成）' '--' @hand
            if ($gitCode -eq 0) { L '代提交了本机没提交的反馈' } else { L ('代提交失败：' + $r) }
        }
        $ahead = G rev-list --count origin/master..HEAD
        if ($gitCode -eq 0 -and [int]$ahead -gt 0) {
            $r = G push origin HEAD:master
            if ($gitCode -eq 0) { L ('补推了 ' + $ahead + ' 个提交') } else { L ('补推失败：' + $r) }
        }
    }

} catch {
    L ('出错：' + $_.Exception.Message)
} finally {
    Remove-Item $lock -Force -ErrorAction SilentlyContinue
}
