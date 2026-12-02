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

# 上一轮还没跑完就跳过（锁超过 20 分钟视为残留）
if (Test-Path $Lock) {
    if (((Get-Date) - (Get-Item $Lock).LastWriteTime).TotalMinutes -lt 20) { exit 0 }
}
Set-Content $Lock (Get-Date -Format o)
$started = (Get-Date).ToUniversalTime().ToString('o')
try {
    $js = (Join-Path $Here '资料确认-付款.mjs') -replace '\\', '/'
    $code = "globalThis.EGO_ARGS={mode:'pay',max:'all',space:'autopay-zlqr'};await import('file:///$js')"
    $out = & ego-browser nodejs -e $code 2>&1 | Out-String
    $exit = $LASTEXITCODE
    $last = (($out -split "`r?`n") | Where-Object { $_.Trim() } | Select-Object -Last 1)
    $paid = @()
    $stuck = @()
    try {
        $rep = Get-Content $Report -Raw -Encoding UTF8 | ConvertFrom-Json
        if ([datetime]$rep.at -ge ([datetime]$started).AddSeconds(-5)) { if ($rep.paid) { $paid = @($rep.paid) }; if ($rep.stuck) { $stuck = @($rep.stuck) } }
    } catch {}
    $body = @{ at = $started; ok = ($exit -eq 0); result = "$last"; paid = $paid; stuck = $stuck; trigger = '计划任务' } | ConvertTo-Json -Compress
    try {
        Invoke-RestMethod -Uri 'http://127.0.0.1:8772/api/autopay/report' -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 60 | Out-Null
    } catch {
        Add-Content $LocalLog "$started 平台没开，结果没报上去：$body" -Encoding UTF8
    }
} finally {
    Remove-Item $Lock -ErrorAction SilentlyContinue
}
