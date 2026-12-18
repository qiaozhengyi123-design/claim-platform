param([switch]$SkipRound)
# 开机准备（2026-12-18 用户要求）：开机登录后，把平台、ego lite、各模块的 ego 空间、财务查询机器人一次全拉起来，
# 再给初审/付款放「立即跑一轮」标记——不用再等 10 分钟/5 分钟才动。
$ErrorActionPreference = 'Continue'
$Root = Split-Path $PSScriptRoot -Parent
$Log = Join-Path $Root '数据\开机准备日志.txt'
function L($m) { try { Add-Content -LiteralPath $Log -Value ('[' + (Get-Date -Format 'HH:mm:ss') + '] ' + $m) -Encoding UTF8 } catch {} }
function PortUp { try { $c = New-Object Net.Sockets.TcpClient; $ok = $c.ConnectAsync('127.0.0.1', 8772).Wait(800) -and $c.Connected; $c.Close(); $ok } catch { $false } }
L '---- 开机准备开始'
Start-Sleep -Seconds 8

# 1) 平台后台服务
if (PortUp) { L '平台 已经在跑' } else {
    $node = Join-Path $Root '程序\node.exe'; $server = Join-Path $Root 'server.js'
    $slog = Join-Path $Root '数据\启动日志.txt'
    try { Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "`"`"$node`" `"$server`" >> `"$slog`" 2>&1`"" -WorkingDirectory $Root -WindowStyle Hidden } catch { L ('平台启动出错：' + $_.Exception.Message) }
    for ($i = 0; $i -lt 120 -and -not (PortUp); $i++) { Start-Sleep -Milliseconds 500 }
    if (PortUp) { L '平台 起来了' } else { L '平台 60 秒没起来' }
}

# 2) ego lite
if (Get-Process -Name 'ego' -ErrorAction SilentlyContinue) { L 'ego lite 已经在跑' } else {
    try { Start-Process -FilePath 'C:\Program Files\Citro Labs\ego lite\Application\ego.exe' -ArgumentList '--source-shortcut-location=desktop'; L 'ego lite 已启动（等它起来）' } catch { L ('ego lite 启不动：' + $_.Exception.Message) }
    Start-Sleep -Seconds 10
}

# 3) 把各模块的 ego 空间先建好（07初审-自动 / autopay-zlqr / fin-bot / 内网查采集 / 全自动-案件读取）
$mjs = Join-Path $PSScriptRoot '开机准备-热空间.mjs'
$code = "await import('file:///" + ($mjs -replace '\\', '/') + "')"
try {
    $null = & ego-browser nodejs -e $code 2>&1 | Out-String
    $warmFile = Join-Path $Root '数据\开机准备-热空间.txt'
    $one = ''
    try { $one = ((Get-Content -LiteralPath $warmFile -Raw -Encoding UTF8) -replace '\s+', ' ').Trim() } catch {}
    L ('热空间：' + $one)
} catch { L ('热空间出错：' + $_.Exception.Message) }

# 4) 财务查询机器人
$bot = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*财务机器人.js*' })
if ($bot.Count) { L ('财务查询机器人 已经在跑 pid=' + $bot[0].ProcessId) } else {
    try { & wscript.exe (Join-Path $Root '工作流\02_财务查询\财务机器人.vbs'); L '财务查询机器人 已叫起'; Start-Sleep -Seconds 5 } catch { L ('财务查询机器人 叫不起来：' + $_.Exception.Message) }
}

# 5) 给初审/付款放「立即跑一轮」标记（两个值守都是每分钟看，下一分钟就开跑）
if (-not $SkipRound) {
    try { Set-Content -LiteralPath (Join-Path $Root '数据\立即跑一轮-初审.flag') -Value (Get-Date -Format 's') -Encoding UTF8 } catch {}
    try { Set-Content -LiteralPath (Join-Path $Root '数据\立即跑一轮-付款.flag') -Value (Get-Date -Format 's') -Encoding UTF8 } catch {}
    L '已放「立即跑一轮」标记（初审/付款）'
}
L '---- 开机准备结束'
