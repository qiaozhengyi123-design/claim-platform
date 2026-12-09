# run-dsh-task.ps1（150）：用命令行起 DSH 做一张 git 通道任务单，进用户指定、DSH 桌面版里看得见的那个对话。
# 由 git-channel.ps1 每分钟巡检时调起（隐藏窗口、不等它），一次一张；跑完自己删锁 数据\git通道-DSH.lock。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File .\run-dsh-task.ps1 -TaskName "148-xxx.json"
# 输出：逐行 JSON 记进 数据\git通道-DSH\<单号>.log；最后一行 RESULT=ok/nofeedback/timeout/error。
param(
    [Parameter(Mandatory = $true)][string]$TaskName
)
$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path          # 仓库根目录
$Data = Join-Path $Root '数据'
$SessionFile = Join-Path $Data 'git通道-DSH会话.json'
$LogDir = Join-Path $Data 'git通道-DSH'
$LockFile = Join-Path $Data 'git通道-DSH.lock'
$FeedDir = Join-Path $Root '与Claude\反馈单'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$num = ($TaskName -split '-')[0]
$LogFile = Join-Path $LogDir ($num + '.log')
function L($m) {
    try { Add-Content $LogFile ('[' + (Get-Date -Format 'MM-dd HH:mm:ss') + '] ' + $m) -Encoding UTF8 } catch {}
}

# DSH 安装位置（照抄 server.js findDshCommand）
$Exe = 'C:\Users\qzy\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe'
$Cli = 'C:\Users\qzy\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js'
$DesktopHome = Join-Path $env:USERPROFILE '.dsh'    # 桌面版自己的数据目录，别用 数据\dsh-home

# 会话配置：用户在 DSH 桌面版里开好一个对话（比如「git 任务单」），把它的会话号填进 数据\git通道-DSH会话.json
if (-not (Test-Path $SessionFile)) { L '没有 数据\git通道-DSH会话.json（会话没配好）'; Write-Output 'RESULT=error'; exit 1 }
$sess = $null
try { $sess = Get-Content $SessionFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch {}
$sessionId = [string]$sess.sessionId
$workspace = [string]$sess.cwd
if (-not $sessionId -or -not ($sessionId -match '^session-')) { L '会话号没填或格式不对（数据\git通道-DSH会话.json 的 sessionId 要写成 session-<uuid>）'; Write-Output 'RESULT=error'; exit 1 }
if (-not $workspace) { $workspace = 'C:\Users\qzy\Desktop\智能体平台总工作区' }

# API key（照抄 server.js：DEEPSEEK_API_KEY 用 数据\settings.json 的 key）
$key = ''
try { $settings = Get-Content (Join-Path $Data 'settings.json') -Raw -Encoding UTF8 | ConvertFrom-Json; $key = [string]$settings.key } catch {}
if (-not $key) { L '读不到 数据\settings.json 的 key'; Write-Output 'RESULT=error'; exit 1 }

function Run-Dsh([string]$prompt) {
    # 起 DSH，提示词从 stdin 喂、写完关 stdin；逐行读 stdout 记日志；超 30 分钟杀进程树
    $env:ELECTRON_RUN_AS_NODE = '1'
    $env:DSH_HOME = $DesktopHome
    $env:DSH_PROFILE = 'headless'
    $env:DEEPSEEK_API_KEY = $key
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Exe
    $psi.Arguments = '--expose-internals "' + $Cli + '" --profile headless --json --approval-policy never --session-id ' + $sessionId + ' -'
    $psi.WorkingDirectory = $workspace
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8   # 150 修：不设就按控制台 GBK 解码，日志里中文乱码
    $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
    $p = New-Object System.Diagnostics.Process
    $p.StartInfo = $psi
    try { $p.Start() | Out-Null } catch { L ('起 DSH 失败：' + $_.Exception.Message); return 'error' }
    L ('DSH 已启动 pid=' + $p.Id)
    try { $pb = [System.Text.Encoding]::UTF8.GetBytes($prompt); $p.StandardInput.BaseStream.Write($pb, 0, $pb.Length); $p.StandardInput.BaseStream.Flush(); $p.StandardInput.BaseStream.Close() } catch { L ('写提示词失败：' + $_.Exception.Message) }
    $outTask = $p.StandardOutput.ReadToEndAsync()
    $errTask = $p.StandardError.ReadToEndAsync()
    $deadline = (Get-Date).AddMinutes(30)
    $timedOut = $false
    while (-not $p.HasExited) {
        if ((Get-Date) -ge $deadline) { $timedOut = $true; try { & taskkill /PID $p.Id /T /F | Out-Null } catch {}; L '超过 30 分钟，已杀进程树'; break }
        Start-Sleep -Milliseconds 500
    }
    try { if (-not $p.HasExited) { $p.WaitForExit() } } catch {}
    $outText = ''; $errText = ''
    try { if ($outTask.Wait(15000)) { $outText = $outTask.Result } } catch {}
    try { if ($errTask.Wait(5000)) { $errText = $errTask.Result } } catch {}
    # 逐行记日志：final/text 全文，其余（tool_call/tool_result/error 等）截 300 字
    foreach ($line in ($outText -split "`r?`n")) {
        $t = $line.Trim()
        if (-not $t) { continue }
        $ev = $null
        try { $ev = $t | ConvertFrom-Json } catch {}
        if ($null -eq $ev) { $s = $t; if ($s.Length -gt 300) { $s = $s.Substring(0, 300) }; L $s; continue }
        $ty = [string]$ev.type
        if ($ty -eq 'final' -or $ty -eq 'text') { L ($ty + ': ' + [string]$ev.text) }
        if ($ty -eq 'final' -and $ev.text) { $script:FinalText = [string]$ev.text }
        else { $s = $t; if ($s.Length -gt 300) { $s = $s.Substring(0, 300) }; L $s }
    }
    if ($errText.Trim()) { $e = $errText.Trim(); if ($e.Length -gt 500) { $e = $e.Substring(0, 500) }; L ('stderr: ' + $e) }
    L ('DSH 退出 code=' + $p.ExitCode)
    if ($timedOut) { return 'timeout' }
    return 'ok'
}

function Has-Feedback { return (@(Get-ChildItem $FeedDir -Filter ($num + '-*.json') -ErrorAction SilentlyContinue).Count -gt 0) }

$base = "这是主脑通过 git 下发的任务单，请按 与Claude\任务单\$TaskName 执行。`n" +
        "先 cd 到仓库根目录 工作区\理赔助手\自动理赔平台，再 git pull --rebase；读 CLAUDE.md → AGENTS.md → 当前状态.md 顶部 → 任务单。`n" +
        "做完写 与Claude\反馈单\$num-<名称>.json，当前状态.md 和 项目总览与变更日志.md 各加一行，自己 commit + push。`n" +
        "回复第一句写结论（直接说这张单干了什么、结果是什么）。`n" +
        "飞书：平台会自动发结果，你自己绝不能用 lark-cli 或任何办法给任何人发飞书消息。"

$result = Run-Dsh $base
if ($result -eq 'ok' -and -not (Has-Feedback)) {
    L '跑完没写反馈单，加一句重起一次'
    $result = Run-Dsh ($base + "上次跑完没写反馈单。这次不管做没做完，最后都必须写 与Claude\反馈单\$num-<名称>.json（做到哪、卡在哪）并 commit + push。")
}
if ($result -eq 'ok') {
    if (Has-Feedback) { L '反馈单已写好'; Write-Output 'RESULT=ok' }
    else { L '要人看：跑了两遍还没写反馈单'; Write-Output 'RESULT=nofeedback' }
} else {
    Write-Output ('RESULT=' + $result)
}
# 151：平台开着就发飞书一句话（只发乔正一，平台那边锁死收件人）；平台没开就不发
try {
    $nb = @{ task = $TaskName; ok = ($result -eq 'ok' -and (Has-Feedback)); reply = [string]$script:FinalText } | ConvertTo-Json -Compress
    Invoke-RestMethod 'http://127.0.0.1:8772/api/git-channel/notify' -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($nb)) -TimeoutSec 15 | Out-Null
    L '飞书一句话已交平台发'
} catch { L ('飞书没发（平台没开或出错）：' + $_.Exception.Message) }
# 删锁，让 git 通道下一分钟能发下一张
Remove-Item $LockFile -Force -ErrorAction SilentlyContinue
