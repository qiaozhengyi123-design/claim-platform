# 启动平台（049）：桌面快捷方式指向 启动平台.vbs → 本脚本。取代 048 改窗口程序（那版一启动就崩，已回滚）
# 只管后台服务，窗口由 启动平台.vbs 打开（050：从隐藏的 PowerShell 里开窗口会开不出来/被挡在后面）
# 退出码：0=服务好了，vbs 去开窗口；2=窗口本来就开着，vbs 把它调到前面；1=出错（已弹窗）
# 每一步都写进 数据\启动日志.txt，起不来先看这个
$ErrorActionPreference = 'Continue'
$Root = Split-Path $PSScriptRoot -Parent                 # 平台目录（本脚本在 源码\ 下）
$Port = 8772
$Url = "http://127.0.0.1:$Port"
$Exe = Join-Path $Root '程序\自动理赔平台.exe'
$Server = Join-Path $Root 'server.js'
$Log = Join-Path $Root '数据\启动日志.txt'
$Log2 = Join-Path $Root '数据\启动平台日志.txt'   # 2026-12-02：启动日志.txt 被后台服务占用写不了，这里另开一份
$sh = New-Object -ComObject WScript.Shell
function Pop($msg) { $null = $sh.Popup($msg, 0, '自动理赔搭建平台', 48) }
function L($m) { try { Add-Content $Log2 ('[启动平台 ' + (Get-Date -Format 'HH:mm:ss') + '] ' + $m) -Encoding UTF8 } catch {} }
New-Item -ItemType Directory -Force -Path (Split-Path $Log) | Out-Null
L '---- 双击快捷方式'
# 059：WebView2 数据目录缺了窗口程序一打开就崩（clr.dll 0xC0000005，DSH 查到的），开窗前先建好
foreach ($d in @((Join-Path $env:LOCALAPPDATA 'Microsoft\EdgeWebView'), (Join-Path $Root '数据\WebView2'))) { try { New-Item -ItemType Directory -Force -Path $d | Out-Null } catch { L ('建目录失败：' + $d) } }
function Up { try { $c = New-Object Net.Sockets.TcpClient; $ok = $c.ConnectAsync('127.0.0.1', $Port).Wait(800) -and $c.Connected; $c.Close(); $ok } catch { $false } }
function KillPort {
    $pids = (netstat -ano | Select-String "LISTENING" | Select-String ":$Port\s") | ForEach-Object { ($_ -split '\s+')[-1] } | Sort-Object -Unique
    foreach ($p in $pids) { if ($p -match '^\d+$' -and $p -ne '0') { taskkill /F /PID $p | Out-Null } }
    for ($i = 0; $i -lt 40 -and (Up); $i++) { Start-Sleep -Milliseconds 250 }
}

# ① 窗口已经开着：直接关掉重开（2026-12-02 改：vbs 的 AppActivate 不可靠，用户双击后说"没反应"；关掉重开保证一定看到窗口）
$wins = @(Get-Process -Name '自动理赔平台' -ErrorAction SilentlyContinue)
if (@($wins | Where-Object { $_.MainWindowHandle -ne 0 }).Count) { L '①窗口已开着，关掉重开'; $wins | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800 }
# 060：刚关掉的窗口留下的 WebView2 后台进程还占着 数据\WebView2，马上再开新窗口会闪退（「关掉后第二三次打开偶尔闪退」）。
# 窗口没开着时，把还挂着本平台数据目录的 msedgewebview2 清掉再开
if (-not @($wins | Where-Object { $_.MainWindowHandle -ne 0 }).Count) {
    try {
        $wv = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like ('*' + (Join-Path $Root '数据\WebView2') + '*') })
        if ($wv.Count) { L ('清掉残留 WebView2 进程 ' + $wv.Count + ' 个'); $wv | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 800 }
    } catch {}
}
if ($wins.Count) { L ('①有 ' + $wins.Count + ' 个没窗口的残留进程，关掉'); $wins | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800 }

# ② 服务在跑：看是不是旧代码 / 卡死
if (Up) {
    $h = $null
    try { $h = Invoke-RestMethod "$Url/api/health" -TimeoutSec 10 } catch {}
    $mtime = [DateTimeOffset]::new((Get-Item $Server).LastWriteTimeUtc).ToUnixTimeMilliseconds()
    if (-not $h -or -not $h.startedAt -or $mtime -gt [int64]$h.startedAt) { L '②后台服务是旧代码或不应答，关掉换新'; KillPort } else { L '②后台服务在跑且是新代码' }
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
    L ('③起后台服务：' + $node)
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "`"`"$node`" `"$Server`" >> `"$Log`" 2>&1`"" -WorkingDirectory $Root -WindowStyle Hidden
    for ($i = 0; $i -lt 120 -and -not (Up); $i++) { Start-Sleep -Milliseconds 500 }
    if (-not (Up)) {
        $tail = (Get-Content $Log -Encoding UTF8 -Tail 8) -join "`n"
        L '③60 秒没起来'
        Pop ("平台后台服务 60 秒没起来。启动日志最后几行：`n`n" + $tail)
        exit 1
    }
    L '③后台服务起来了'
}
exit 0
