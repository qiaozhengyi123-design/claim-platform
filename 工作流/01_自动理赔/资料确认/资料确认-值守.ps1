# 资料确认 · 自动付款值守（由 Windows 计划任务每 5 分钟调用，不经过平台/DSH，避开 ego 的沙箱检测）
# 开关：平台工作台的值守开关写 数据\自动付款.json 的 enabled；这里每轮先看开关，关着就直接退出
# 结果：POST 给平台 /api/autopay/report（平台记日志、付了发飞书）；平台没开就写到本地日志
$ErrorActionPreference = 'Continue'
$Here = $PSScriptRoot
$Root = (Resolve-Path (Join-Path $Here '..\..\..')).Path          # 仓库根 = 平台目录
$Cfg = Join-Path $Root '数据\自动付款.json'
$Lock = Join-Path $env:TEMP 'zlqr-autopay.lock'
$Report = 'C:\Users\qzy\Desktop\智能体平台总工作区\资料确认\资料确认-最近一次.json'
$LocalLog = Join-Path $Root '数据\自动付款-值守日志.txt'

try { $enabled = (Get-Content $Cfg -Raw -Encoding UTF8 | ConvertFrom-Json).enabled } catch { $enabled = $true }
if ($enabled -eq $false) { exit 0 }

# 064：计划任务每分钟叫一次。没人点「立即跑一次」（平台放的标记）、离上次开跑又不到 5 分钟，就直接退出
$Flag = Join-Path $Root '数据\立即跑一轮-付款.flag'
$Stamp = Join-Path $Root '数据\自动付款-上次开跑.txt'
$due = -not (Test-Path $Stamp) -or (((Get-Date) - (Get-Item $Stamp).LastWriteTime).TotalMinutes -ge 4.5)
if (-not (Test-Path $Flag) -and -not $due) { exit 0 }

# 上一轮还没跑完就跳过（锁超过 20 分钟视为残留；标记留着，等这轮跑完下一分钟再跑）
if (Test-Path $Lock) {
    if (((Get-Date) - (Get-Item $Lock).LastWriteTime).TotalMinutes -lt 20) { exit 0 }
}
Set-Content $Lock (Get-Date -Format o)
Remove-Item $Flag -Force -ErrorAction SilentlyContinue
Set-Content $Stamp (Get-Date -Format o)
$started = (Get-Date).ToUniversalTime().ToString('o')
try {
    $js = (Join-Path $Here '资料确认-付款.mjs') -replace '\\', '/'
    $code = "globalThis.EGO_ARGS={mode:'pay',max:'all',space:'autopay-zlqr'};await import('file:///$js')"
    $out = & ego-browser nodejs -e $code 2>&1 | Out-String
    $exit = $LASTEXITCODE
    $nonEmpty = @(($out -split "`r?`n") | Where-Object { $_.Trim() })
    $last = ($nonEmpty | Select-Object -Last 1)
    # 321：出错时最后一行常只有「ego's nodejs process exited with code 1」，把最后 8 行一起报上去才看得出错在哪
    $detail = if ($exit -ne 0) { (($nonEmpty | Select-Object -Last 8) -join ' | ') } else { '' }
    $paid = @()
    $stuck = @()
    try {
        $rep = Get-Content $Report -Raw -Encoding UTF8 | ConvertFrom-Json
        if ([datetime]$rep.at -ge ([datetime]$started).AddSeconds(-5)) { if ($rep.paid) { $paid = @($rep.paid) }; if ($rep.stuck) { $stuck = @($rep.stuck) } }
    } catch {}
    $body = @{ at = $started; ok = ($exit -eq 0); result = "$last"; detail = "$detail"; paid = $paid; stuck = $stuck; trigger = '计划任务' } | ConvertTo-Json -Compress
    try {
        Invoke-RestMethod -Uri 'http://127.0.0.1:8772/api/autopay/report' -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 60 | Out-Null
    } catch {
        Add-Content $LocalLog "$started 平台没开，结果没报上去：$body" -Encoding UTF8
    }
} finally {
    Remove-Item $Lock -ErrorAction SilentlyContinue
}
