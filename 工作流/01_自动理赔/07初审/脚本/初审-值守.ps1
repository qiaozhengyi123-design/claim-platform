# 自动初审值守（Windows 计划任务每 10 分钟调用，不经过平台/DSH，避开 ego 的沙箱检测）
# 开关：工作台「自动初审」卡片的开关写 数据\自动初审.json 的 enabled（默认关）；关着直接退出
# 一轮：刷新 07 初审列表 → 没跑过的新案逐件 采集/对比/出结论 → 7 项齐了就交给填表 exe 登记台账 → 结果报给平台
$ErrorActionPreference = 'Continue'
# 137：一键脚本把输出设成 UTF-8，这边也按 UTF-8 读，否则 RUN_FILE 中文路径按 GBK 解成乱码、找不到本轮结果，新案全走了「补登」（136 DSH 查因）
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$Here = $PSScriptRoot
$Root = 'C:\Users\qzy\Desktop\智能体平台总工作区\工作区\理赔助手\自动理赔平台'   # 仓库根 = 平台目录（原来用 ..\..\..\.. 相对路径算错层，2026-12-02 改成绝对路径）
$Cfg = Join-Path $Root '数据\自动初审.json'
$Sent = Join-Path $Root '数据\台账登记-已发.json'
$Base = 'C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比'   # 初审运行目录（任务单里的「覆盖到运行目录」）
$Lock = Join-Path $env:TEMP 'chushen-watch.lock'
$LocalLog = Join-Path $Root '数据\自动初审-值守日志.txt'

$c = $null
try { $c = Get-Content $Cfg -Raw -Encoding UTF8 | ConvertFrom-Json } catch {}
if (-not $c -or $c.enabled -ne $true) { exit 0 }
$max = if ($c.max) { [int]$c.max } else { 5 }
$inbox = if ($c.ledgerInbox) { [string]$c.ledgerInbox } else { Join-Path ([Environment]::GetFolderPath('Desktop')) '智能体平台总工作区\台账收件' }
$register = ($c.register -ne $false)

# 065：登记台账的「案件类型」跟初审判断走（R1 按发票自费算出的简易/普通，用户 2026-12-03）；判不出来才用初审页上显示的
function LedgerLines($no, $f) {
    $type = [string]$f.'案件类型'
    try {
        $res = Get-Content -LiteralPath (Join-Path $Base "原始\案件-$no\对比结果.json") -Raw -Encoding UTF8 | ConvertFrom-Json
        $r1 = @($res.'规则' | Where-Object { $_.'编号' -eq 'R1' -and $_.'案件类型' })[0]
        if ($r1 -and ([string]$r1.'案件类型') -match '(普通|简易)') { $type = $Matches[1] }
    } catch {}
    $vals = [ordered]@{ '立案号' = $f.'立案号'; '出险人' = $f.'出险人'; '出险地点' = $f.'出险地点'; '理赔类型' = $f.'理赔类型'; '案件类型' = $type; '投保人' = $f.'投保人'; '业务员' = $f.'业务员' }
    return @('CLAIM_ASSISTANT_V1') + @($vals.Keys | ForEach-Object { "$_=" + ([string]$vals[$_] -replace '\s', '') })
}

# 314：登记台账不再等一整轮跑完（每分钟扫一遍，不管这一轮跑没跑完）。
# 335：也不再等出结论——用户 12-17「只要把案件上需要填表的信息获取到就填，而不是所有图片认完出结果再填」。
# 采集一写出 7 项（登记字段），下一分钟就交给填表程序，案件类型先用初审页上的；认完图出了结论、R1 判的简易/普通和登的不一样，
# 再交一包改正（收件员按立案号找到同一行覆盖，不会多出一行）。页面上没有案件类型的，才等结论出来再登。只有这一处往收件夹写。
$TypeSent = Join-Path $Root '数据\台账登记-案件类型.json'
function Register-Ready {
    if (-not $register) { return @() }
    $rl = Join-Path $env:TEMP 'chushen-ledger.lock'
    if ((Test-Path $rl) -and ((Get-Date) - (Get-Item $rl).LastWriteTime).TotalMinutes -lt 5) { return @() }
    Set-Content $rl (Get-Date -Format o)
    $out = @(); $fix = @()
    try {
        $sm = @{}; $tm = @{}
        try { (Get-Content $Sent -Raw -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $sm[$_.Name] = $_.Value } } catch {}
        try { (Get-Content $TypeSent -Raw -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $tm[$_.Name] = [string]$_.Value } } catch {}
        Get-ChildItem -Path (Join-Path $Base '原始') -Filter 'Ego-07-登记字段-*.json' -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.LastWriteTime -ge (Get-Date).Date.AddDays(-2) } | ForEach-Object {
                $no = $_.BaseName -replace '^Ego-07-登记字段-', ''
                if ($no -notmatch '^LA\d{10,}$') { return }
                $hasRes = Test-Path -LiteralPath (Join-Path $Base "原始\案件-$no\对比结果.json")
                if ($sm.ContainsKey($no) -and -not ($hasRes -and $tm.ContainsKey($no))) { return }   # 登过了，又不用改正
                try { $lj = Get-Content -LiteralPath $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return }
                if (@($lj.missing | Where-Object { $_ -ne '案件类型' }).Count -gt 0) { return }   # 案件类型缺了可以等 R1 补
                # 320：整包里的立案号必须就是这件（0764 那包装的是 0760，写进了 0760 那行、0764 没登）
                if ([string]$lj.fields.'立案号' -ne $no) { if (-not $sm.ContainsKey($no)) { Add-Content $LocalLog "$(Get-Date -Format s) 登记跳过 尾号$($no.Substring($no.Length - 4))：整包立案号是尾号$(([string]$lj.fields.'立案号') -replace '^.*(.{4})$', '$1')" -Encoding UTF8 }; return }
                $lines = LedgerLines $no $lj.fields
                $type = [string](@($lines | Where-Object { $_ -like '案件类型=*' })[0]) -replace '^案件类型=', ''
                if (-not $type) { return }   # 页面上没案件类型、也还没结论 → 等结论
                if ($sm.ContainsKey($no) -and $tm[$no] -eq $type) { return }   # 出了结论，案件类型跟登的一样
                New-Item -ItemType Directory -Force -Path $inbox | Out-Null
                [IO.File]::WriteAllText((Join-Path $inbox "$no.txt"), ($lines -join "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
                if ($sm.ContainsKey($no)) { $fix += ($no.Substring($no.Length - 4) + '：' + $tm[$no] + '→' + $type) } else { $out += $no }
                $sm[$no] = (Get-Date -Format s); $tm[$no] = $type
            }
        if ($out.Count -or $fix.Count) {
            $sm | ConvertTo-Json | Set-Content $Sent -Encoding UTF8
            $tm | ConvertTo-Json | Set-Content $TypeSent -Encoding UTF8
        }
        if ($out.Count) { Add-Content $LocalLog "$(Get-Date -Format s) 交给填表程序 $($out.Count) 件：$((($out | ForEach-Object { $_.Substring($_.Length - 4) }) -join '、'))" -Encoding UTF8 }
        if ($fix.Count) { Add-Content $LocalLog "$(Get-Date -Format s) 出了结论、案件类型改正 $($fix.Count) 件：$($fix -join '；')" -Encoding UTF8 }
    } catch { Add-Content $LocalLog "$(Get-Date -Format s) 登记台账出错：$($_.Exception.Message)" -Encoding UTF8 }
    finally { Remove-Item $rl -ErrorAction SilentlyContinue }
    return $out
}
$null = Register-Ready

# 064：计划任务每分钟叫一次。没人点「立即跑一轮」（平台放的标记）、离上次开跑又不到间隔，就直接退出
$Flag = Join-Path $Root '数据\立即跑一轮-初审.flag'
$Stamp = Join-Path $Root '数据\自动初审-上次开跑.txt'
$every = if ($c.intervalMin) { [double]$c.intervalMin } else { 10 }
$due = -not (Test-Path $Stamp) -or (((Get-Date) - (Get-Item $Stamp).LastWriteTime).TotalMinutes -ge ($every - 0.5))
if (-not (Test-Path $Flag) -and -not $due) { exit 0 }

# 上一轮没跑完就跳过（锁超过 90 分钟视为残留；标记留着，等这轮跑完下一分钟再跑）
# 421：超过 90 分钟也先看上一轮的一键还在不在跑——影像多的案子（0311 有 130 张）一轮能超过 90 分钟，不能当残留再开一轮；6 小时封顶
if (Test-Path $Lock) {
    $age = ((Get-Date) - (Get-Item $Lock).LastWriteTime).TotalMinutes
    if ($age -lt 90) { exit 0 }
    if ($age -lt 360 -and @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*07初审-一键*' }).Count -gt 0) { exit 0 }
}
Set-Content $Lock (Get-Date -Format o)
Remove-Item $Flag -Force -ErrorAction SilentlyContinue
Set-Content $Stamp (Get-Date -Format o)
# 049：上一轮初审进程已经不在了却还挂着控制权票据（进程被强停时 finally 走不到），先清掉，否则这一轮「控制权被占用，未开工」
try {
    $alive = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*07初审-一键*' })
    $db = 'C:\Users\qzy\Desktop\智能体平台总工作区\电脑调度.sqlite3'
    $py = 'C:\Users\qzy\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
    if ($alive.Count -eq 0 -and (Test-Path $db) -and (Test-Path $py)) {
        $n = & $py -c "import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);r=c.execute('DELETE FROM jobs WHERE active=1 AND task LIKE ?',('07初审%',));c.commit();print(r.rowcount)" $db 2>&1
        if ("$n" -match '^[1-9]') { Add-Content $LocalLog "$(Get-Date -Format s) 清掉残留控制权票据 $n 个" -Encoding UTF8 }
    }
} catch {}
$started = (Get-Date).ToUniversalTime().ToString('o')
$env:CLAIM_PLATFORM_ROOT = $Root      # 采集脚本按这个找网页插件的取值函数
# 255：每轮开跑前把仓库里的脚本和规则表同步到运行目录（DSH 255 查出运行目录脚本一直是旧的，改了不生效）——内容不一样才拷
try {
    $synced = 0
    # 261：计划任务要是跑的是运行目录里那份值守，$Here 就是运行目录，「同步」成了自己拷自己（DSH 260 查出运行目录一直是旧脚本）→ 这时从仓库拷
    $Repo = 'C:\Users\qzy\Desktop\智能体平台总工作区\工作区\理赔助手\自动理赔平台\工作流\01_自动理赔\07初审\脚本'
    $Src = if ((Test-Path -LiteralPath (Join-Path $Here '07初审-一键.ps1')) -and ((Resolve-Path -LiteralPath $Here).Path -ne (Resolve-Path -LiteralPath $Base).Path)) { $Here } else { $Repo }
    $srcs = @(Get-ChildItem -LiteralPath $Src -File | Where-Object { $_.Extension -in '.py', '.mjs', '.ps1' })
    $rules = Join-Path (Split-Path $Src -Parent) '规则'
    if (Test-Path $rules) { $srcs += @(Get-ChildItem -LiteralPath $rules -File -Filter '*.json') }
    foreach ($f in $srcs) {
        $dst = Join-Path $Base $f.Name
        if (-not (Test-Path -LiteralPath $dst) -or (Get-FileHash -LiteralPath $dst).Hash -ne (Get-FileHash -LiteralPath $f.FullName).Hash) {
            Copy-Item -LiteralPath $f.FullName -Destination $dst -Force; $synced++
        }
    }
    if ($synced) { Add-Content $LocalLog "$(Get-Date -Format s) 同步脚本/规则表到运行目录 $synced 个（从 $Src）" -Encoding UTF8 }
    if (-not $srcs.Count) { Add-Content $LocalLog "$(Get-Date -Format s) 同步脚本：源目录 $Src 一个文件都没有，没同步" -Encoding UTF8 }
} catch { Add-Content $LocalLog "$(Get-Date -Format s) 同步脚本失败：$($_.Exception.Message)" -Encoding UTF8 }
try {
    $simpleArg = @(); if ($c.autoSimple -ne $false) { $simpleArg = @('-SetSimple') }   # 071：默认开；不要了在 数据\自动初审.json 写 "autoSimple": false
    if ($c.autoDedupe -ne $false) { $simpleArg += @('-Dedupe') }   # 197：内网删重复影像（用户 12-12 授权），默认开；不要了写 "autoDedupe": false
    if ($c.autoFixOcc -ne $false) { $simpleArg += @('-FixOcc') }   # 228：理赔层职业改成保单层的（用户 12-13 授权），默认开；不要了写 "autoFixOcc": false
    if ($c.autoStatement -ne $false) { $simpleArg += @('-Statement') }   # 223：孙辈缺出生证明自动生成并传情况说明（用户 12-12/13 授权），默认开；不要了写 "autoStatement": false
    $out = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Base '07初审-一键.ps1') -ListOnly -All -MaxCases $max -NoAlert @simpleArg 2>&1 | Out-String
    $runFile = (($out -split "`r?`n") | Where-Object { $_ -match '^RUN_FILE=' } | Select-Object -Last 1) -replace '^RUN_FILE=', ''
    $cases = @()
    if ($runFile -and (Test-Path -LiteralPath $runFile)) {
        try { $cases = @((Get-Content -LiteralPath $runFile -Raw -Encoding UTF8 | ConvertFrom-Json).results) } catch { Add-Content $LocalLog "$started 读一键运行结果失败：$($_.Exception.Message)" -Encoding UTF8 }
    } elseif ($runFile) { Add-Content $LocalLog "$started 找不到一键运行结果文件：$runFile" -Encoding UTF8 }
    # 登记台账：7 项齐了写一个整包 .txt 进收件夹，填表 exe 自己取（缺项的不登，报给平台）
    $sentMap = @{}
    try { (Get-Content $Sent -Raw -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $sentMap[$_.Name] = $_.Value } } catch {}
    $done = @()
    foreach ($r in $cases) {
        $no = [string]$r.case_no
        $item = [ordered]@{ case_no = $no; ok = [bool]$r.ok; ledger = ''; gone = [bool]$r.gone }
        # 322：这一轮是「认图代码改了、老件重跑」的（不是新案）——平台发飞书时不算进「跑完 N 件」
        $rv = Join-Path $Base "原始\案件-$no\重跑版本.json"
        $item.rerun = [bool]((Test-Path -LiteralPath $rv) -and ((Get-Item -LiteralPath $rv).LastWriteTime -ge ([datetime]::Parse($started)).AddMinutes(-1)))
        if ($r.gone) { $item.ledger = '已不在待办（可能已办走），跳过' }
        if ($r.ok -and $register) {
            $lf = Join-Path $Base ("原始\案件-$no\Ego-07-登记字段-$no.json")
            if ($sentMap.ContainsKey($no)) { $item.ledger = '已登记过' }
            elseif (-not (Test-Path -LiteralPath $lf)) { $item.ledger = '没取到登记字段' }
            else {
                $lj = Get-Content -LiteralPath $lf -Raw -Encoding UTF8 | ConvertFrom-Json
                if (@($lj.missing).Count -gt 0) {
                    # 7 项本该都能取到，缺了说明采集漏了：马上重采一次（页面没加载完是常见原因）
                    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Base '07初审-一键.ps1') -CaseNo $no -Force -NoAlert 2>&1 | Out-Null
                    try { $lj = Get-Content -LiteralPath $lf -Raw -Encoding UTF8 | ConvertFrom-Json } catch {}
                }
                if (@($lj.missing).Count -gt 0) { $item.ledger = '采集漏了 ' + (@($lj.missing) -join '、') + '（重采一次还缺），没登记' }
                else { $item.ledger = '待登记' }   # 314：统一由 Register-Ready 交给填表程序（下面马上跑一次）
            }
        }
        $done += $item
    }
    # 055：缺项没登记的件自动重采（比如当时业务员没取到）：近 3 天跑过、缺项、没登记、还在最新 07 列表里（已经办走的件页面不对，重采没用）、
    # 每件最多重采 2 次、每轮最多 3 件。重采完下面的补登会接着把它交给填表程序；办走了的件只能手动登记（飞书已提醒过）
    if ($register) {
        $RetryFile = Join-Path $Root '数据\台账补采.json'
        $retry = @{}
        try { (Get-Content $RetryFile -Raw -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties | Where-Object { $_.Name } | ForEach-Object { $retry[$_.Name] = [int]$_.Value } } catch {}
        $listTxt = ''
        $lst = Get-ChildItem -Path (Join-Path $Base '原始') -Filter '案件清单-07-*.json' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if ($lst) { $listTxt = Get-Content -LiteralPath $lst.FullName -Raw -Encoding UTF8 }
        $redo = @(Get-ChildItem -Path (Join-Path $Base '原始') -Filter 'Ego-07-登记字段-*.json' -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.LastWriteTime -ge (Get-Date).Date.AddDays(-2) } | ForEach-Object {
                $no = $_.BaseName -replace '^Ego-07-登记字段-', ''
                # 058：立案号不像样的（比如采集失败留下的「Ego-07-登记字段-.json」）跳过——空键会让重采计数存不下来，同一件每轮都重采
                if ($no -notmatch '^LA\d{10,}$' -or $sentMap.ContainsKey($no) -or ($retry[$no] -ge 2) -or ($listTxt -notmatch [regex]::Escape($no))) { return }
                try { $lj = Get-Content -LiteralPath $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return }
                if (@($lj.missing).Count -gt 0 -or [string]$lj.fields.'立案号' -ne $no) { $no }   # 320：整包立案号不是这件的也重采
            } | Select-Object -First 3)
        foreach ($no in $redo) {
            $retry[$no] = 1 + [int]$retry[$no]
            & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Base '07初审-一键.ps1') -CaseNo $no -Force -NoAlert 2>&1 | Out-Null
            $done += [ordered]@{ case_no = $no; ok = $true; ledger = '缺项重采第 ' + $retry[$no] + ' 次' }
        }
        $retry.Remove('')
        $retry | ConvertTo-Json | Set-Content $RetryFile -Encoding UTF8
    }
    # 051 的补登并进 Register-Ready（314）：这一轮新跑完的、早先缺项后来补齐的，都在这里交
    $reg = @(Register-Ready)
    foreach ($it in $done) { if ($reg -contains [string]$it.case_no) { $it.ledger = '已交给填表程序' } }
    $done += @($reg | Where-Object { -not (@($done | ForEach-Object { [string]$_.case_no }) -contains $_) } | ForEach-Object { [ordered]@{ case_no = $_; ok = $true; ledger = '补登：已交给填表程序' } })
    $tail = (($out -split "`r?`n") | Where-Object { $_.Trim() } | Select-Object -Last 1)
    $body = @{ at = $started; ok = $true; result = "$tail"; cases = $done } | ConvertTo-Json -Compress -Depth 4
    try {
        Invoke-RestMethod -Uri 'http://127.0.0.1:8772/api/chushen/report' -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 60 | Out-Null
    } catch { Add-Content $LocalLog "$started 平台没开，结果没报上去：$body" -Encoding UTF8 }
} catch {
    Add-Content $LocalLog "$started 出错：$($_.Exception.Message)" -Encoding UTF8
} finally {
    Remove-Item $Lock -ErrorAction SilentlyContinue
}
