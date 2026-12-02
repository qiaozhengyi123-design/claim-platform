# 启动平台（049）：桌面快捷方式指向 启动平台.vbs → 本脚本。取代 048 改窗口程序（那版一启动就崩，已回滚）
# 做四件事：①窗口已经开着就调到前面 ②后台服务比 server.js 旧（打过补丁没重启）或卡死就关掉 ③没在跑就起服务、最多等 60 秒 ④打开窗口
$ErrorActionPreference = 'Continue'
$Root = Split-Path $PSScriptRoot -Parent                 # 平台目录（本脚本在 源码\ 下）
$Port = 8772
$Url = "http://127.0.0.1:$Port"
$Exe = Join-Path $Root '程序\自动理赔平台.exe'
$Server = Join-Path $Root 'server.js'
$Log = Join-Path $Root '数据\启动日志.txt'
$sh = New-Object -ComObject WScript.Shell
function Pop($msg) { $null = $sh.Popup($msg, 0, '自动理赔搭建平台', 48) }
function Up { try { $c = New-Object Net.Sockets.TcpClient; $ok = $c.ConnectAsync('127.0.0.1', $Port).Wait(800) -and $c.Connected; $c.Close(); $ok } catch { $false } }
function KillPort {
    $pids = (netstat -ano | Select-String "LISTENING" | Select-String ":$Port\s") | ForEach-Object { ($_ -split '\s+')[-1] } | Sort-Object -Unique
    foreach ($p in $pids) { if ($p -match '^\d+$' -and $p -ne '0') { taskkill /F /PID $p | Out-Null } }
    for ($i = 0; $i -lt 40 -and (Up); $i++) { Start-Sleep -Milliseconds 250 }
}

# ① 窗口已经开着：调到前面就走
if (Get-Process -Name '自动理赔平台' -ErrorAction SilentlyContinue) {
    if (-not $sh.AppActivate('自动理赔搭建平台')) { Pop '平台窗口已经开着（可能最小化在任务栏），点任务栏图标就能看到。' }
    exit 0
}

# ② 服务在跑：看是不是旧代码 / 卡死
if (Up) {
    $h = $null
    try { $h = Invoke-RestMethod "$Url/api/health" -TimeoutSec 10 } catch {}
    $mtime = [DateTimeOffset]::new((Get-Item $Server).LastWriteTimeUtc).ToUnixTimeMilliseconds()
    if (-not $h -or -not $h.startedAt -or $mtime -gt [int64]$h.startedAt) { KillPort }
}

# ③ 没在跑就起服务
if (-not (Up)) {
    $node = @(
        (Join-Path $Root '程序\node.exe'),
        "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe",
        'C:\Program Files\nodejs\node.exe',
        "$env:LOCALAPPDATA\Programs\nodejs\node.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $node) { $c = Get-Command node.exe -ErrorAction SilentlyContinue; if ($c) { $node = $c.Source } }
    if (-not $node) { Pop '没有找到 Node.js，平台起不来。'; exit 1 }
    New-Item -ItemType Directory -Force -Path (Split-Path $Log) | Out-Null
    Add-Content $Log ("==== " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + " 启动平台.ps1 起服务") -Encoding UTF8
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "`"`"$node`" `"$Server`" >> `"$Log`" 2>&1`"" -WorkingDirectory $Root -WindowStyle Hidden
    for ($i = 0; $i -lt 120 -and -not (Up); $i++) { Start-Sleep -Milliseconds 500 }
    if (-not (Up)) {
        $tail = (Get-Content $Log -Encoding UTF8 -Tail 8) -join "`n"
        Pop ("平台后台服务 60 秒没起来。启动日志最后几行：`n`n" + $tail)
        exit 1
    }
}

# ④ 开窗口（窗口程序看到服务已经在跑，会直接打开）
Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe)
