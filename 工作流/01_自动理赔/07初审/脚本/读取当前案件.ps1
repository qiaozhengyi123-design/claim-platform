param([int]$TimeoutSec = 900)
# 「读取当前案件」：取票 → 采集当前打开的初审页面 → 本地对比 → 交票/恢复暂停
$ErrorActionPreference = 'Stop'
$Base = 'C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比'
$Root = 'C:\Users\qzy\Desktop\智能体平台总工作区'
$Py = 'C:\Users\qzy\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
$Queue = Join-Path $Root '电脑控制权.py'
$Capture = Join-Path $Base '采集当前案件.ps1'
$Cli = Join-Path $Base '对比台-CLI.py'
$env:PYTHONIOENCODING = 'utf-8'

function Q([string[]]$a) { $o = & $Py $Queue @a 2>&1 | Out-String; [pscustomobject]@{ code = $LASTEXITCODE; text = $o.Trim() } }

$held = $false; $resumed = $false; $ticket = $null
try {
    $st = & $Py $Queue status 2>&1 | Out-String | ConvertFrom-Json
    if ($st.paused) { $r = Q @('resume'); if ($r.code -ne 0) { throw 'RESUME_FAILED' }; $resumed = $true }
    $rq = Q @('request', '管理岗', '界面读取当前初审案件（只读）', '0')
    if ($rq.code -ne 0) { throw 'REQUEST_FAILED' }
    $ticket = $rq.text
    $cl = Q @('claim', $ticket)
    if ($cl.code -ne 0) { $null = Q @('cancel', $ticket); throw 'CLAIM_FAILED' }
    $held = $true
    $ck = Q @('check', $ticket)
    if ($ck.code -ne 0) { throw 'CHECK_FAILED' }

    $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $Capture -Ticket $ticket 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw ('CAPTURE_FAILED: ' + $out) }
    $m = [regex]::Match($out, 'CASE=(\S+)')
    if (-not $m.Success) { throw ('CASE_NOT_FOUND: ' + $out) }
    $case = $m.Groups[1].Value
    $dir = Join-Path $Base ('原始\案件-' + $case)

    $args = @($Cli, '--input', (Join-Path $dir ('Ego-07-真实-' + $case + '.json')), '--out', $dir)
    $ex = Join-Path $dir ('Ego-07-补采2-' + $case + '.json'); if (Test-Path -LiteralPath $ex) { $args += @('--extra', $ex) }
    $oc = Join-Path $dir ('Ego-07-保单职业-' + $case + '.json'); if (Test-Path -LiteralPath $oc) { $args += @('--policy-occ', $oc) }
    $co = & $Py @args 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw ('COMPARE_FAILED: ' + $co) }
    Write-Output ('CASE=' + $case)
    Write-Output ('DIR=' + $dir)
} finally {
    try { if ($held -and $ticket) { $null = Q @('release', $ticket) } } catch {}
    try { if ($resumed) { $null = Q @('pause') } } catch {}
}
