# 07 初审一键（模板主入口）
# 用法：
#   .\07初审-一键.ps1 -CaseNo LA8641032026000001        # 单案：换案→采集→对比→意见
#   .\07初审-一键.ps1 -All -MaxCases 3                    # 按案件清单批量，跳过已完成
#   .\07初审-一键.ps1 -ListOnly                           # 只刷新 07 列表案件清单
#   .\07初审-一键.ps1 -CompareOnly -CaseNo <no>           # 只重跑本地对比（不动浏览器）
#   .\07初审-一键.ps1 -Api -CaseNo <no>                   # 接口路线：打开案件→被动抓接口→规则打分（不爬页面）
# 只读业务系统：不点保存/提交/删除/下发/确定；真实数据只留本机。
param(
    [string]$CaseNo,
    [switch]$All,
    [switch]$ListOnly,
    [switch]$CompareOnly,
    [switch]$Force,
    [int]$MaxCases = 0,
    [switch]$SkipImages,
    [switch]$NoAlert,
    [switch]$Api,
    [switch]$Cloud,
    [switch]$Dedupe,
    [switch]$FixOcc,        # 228：理赔层职业对不上、保单层代码在现行表 → 内网把理赔层职业改成保单层的（修改+保存不提交）。用户 2026-12-13 授权
    [switch]$Statement,     # 223：孙辈缺出生证明 → 自动生成情况说明（关系按理赔层申请人/出险人性别）并传内网补充资料类。用户 2026-12-12/13 授权
    [string]$SignFrom = 'C:\Users\qzy\Desktop\情况说明-没有出生证明.doc',   # 用户本人签名的样板        # 197：影像识别找出的重复页（完全一样的图/同号发票），在内网「影像查询及修改」删掉，每组留第一张。用户 2026-12-12 授权
    [switch]$SetSimple,     # 071：初审判成简易、页面还是普通 → 点简易案件圆点、修改、保存（不提交）。用户 2026-12-04 授权
    [switch]$SimpleProbe    # 071：只读看一眼案件类型圆点和 修改/保存/提交 按钮，不点
)
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$Base = 'C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比'
$Root = 'C:\Users\qzy\Desktop\智能体平台总工作区'
$Py = 'C:\Users\qzy\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
$Queue = Join-Path $Root '电脑控制权.py'
$egoDir = 'C:\Program Files\Citro Labs\ego lite\Application'; $latest = (Get-ChildItem -LiteralPath $egoDir -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'ego-browser.exe') } | Sort-Object { try { [version]($_.Name -replace '[^0-9.]','') } catch { [version]'0.0' } } -Descending | Select-Object -First 1); $Ego = if ($latest) { Join-Path $latest.FullName 'ego-browser.exe' } else { 'ego-browser.exe' }
$Cli = Join-Path $Base '对比台-CLI.py'
$OpenMjs = Join-Path $Base '07初审-打开案件.mjs'
$CapMjs = Join-Path $Base '采集当前案件.mjs'
$ListMjs = Join-Path $Base '07初审-采集列表.mjs'
$ImgMjs = Join-Path $Base '07初审-采集影像.mjs'
$BackMjs = Join-Path $Base '07初审-回列表.mjs'
$SimpleMjs = Join-Path $Base '07初审-设简易案件.mjs'
$DedupMjs = Join-Path $Base '07初审-删重复影像.mjs'
$OccMjs = Join-Path $Base '07初审-改职业.mjs'
$StmtPy = Join-Path $Base '情况说明生成.py'
$StmtMjs = Join-Path $Base '07初审-传情况说明.mjs'
$ApiMjs = Join-Path $Base '接口拉取_只读.mjs'
$ApiPy = Join-Path $Base '接口对比.py'
$OcrScript = Join-Path $Base '影像识别.py'
$env:CLAIM_OCR_CALLER = '一键'   # 354：白天只有一键（值守跑新件）能认字，影像识别.make_engine 认这个
$CloudScript = Join-Path $Base '影像云识别.py'
# 装了 rapidocr 的那个 python（010 反馈：C:\Users\qzy\Tools\rapidocr，DSH 自带 python 没有 rapidocr）。找不到就跳过 OCR
$OcrPy = 'C:\Users\qzy\Tools\rapidocr\Scripts\python.exe'
$Log = Join-Path $Base '班次运行日志.txt'
$Alert = Join-Path $Root '管理调度\任务栏提醒.ps1'
$env:PYTHONIOENCODING = 'utf-8'

# 075：工作台「自动初审」卡片实时显示正在审哪件、到哪一步——批量跑时每到一步改一下进度文件里的 step
$ProgFile = Join-Path $Base '自动初审-进度.json'
function Prog([string]$step) {
    try {
        $p = Get-Content -LiteralPath $ProgFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if (-not $p.running) { return }
        $p | Add-Member -NotePropertyName step -NotePropertyValue $step -Force
        $p | Add-Member -NotePropertyName stepAt -NotePropertyValue (Get-Date).ToString('o') -Force
        $p | ConvertTo-Json | Set-Content -LiteralPath $ProgFile -Encoding utf8
    } catch { }
}
function Say([string]$m) {
    $line = ('[{0}] {1}' -f (Get-Date).ToString('HH:mm:ss'), $m)
    Add-Content -LiteralPath $Log -Value $line -Encoding utf8
    Write-Host $line
}
function Q([string[]]$a) {
    $o = & $Py $Queue @a 2>&1 | Out-String
    [pscustomobject]@{ code = $LASTEXITCODE; text = $o.Trim() }
}
# 049：每次调 ego 都限时（默认 8 分钟，刷列表 5 分钟），超时强停。以前 ego 卡住整个脚本就卡死，
# finally 走不到，控制权票据一直挂着 active，后面每轮都「控制权被占用，未开工」
function Ego([string]$mjs, [int]$TimeoutSec = 480) {
    $url = 'file:///' + ($mjs -replace '\\', '/')
    $out = [IO.Path]::GetTempFileName(); $err = [IO.Path]::GetTempFileName()
    $code = 1
    try {
        $p = Start-Process -FilePath $Ego -ArgumentList @('nodejs', '-e', ('"await import(' + "'" + $url + "'" + ')"')) -NoNewWindow -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
        $null = $p.Handle   # PS5 不先取句柄 ExitCode 会是空
        if (-not $p.WaitForExit($TimeoutSec * 1000)) {
            & taskkill.exe /T /F /PID $p.Id 2>&1 | Out-Null
            Say ('ego 超过 ' + $TimeoutSec + ' 秒没结束，已强停：' + (Split-Path $mjs -Leaf))
            $code = 124
        } else { $p.WaitForExit(); $code = $p.ExitCode }
    } catch { Say ('ego 启动失败：' + $_.Exception.Message) }
    $text = ''
    foreach ($f in @($out, $err)) { try { $text += (Get-Content -LiteralPath $f -Raw -Encoding utf8) + "`n" } catch {} ; Remove-Item -LiteralPath $f -ErrorAction SilentlyContinue }
    [pscustomobject]@{ code = $code; text = $text.Trim() }
}
# 143：刷列表连不上 ego 就自动重启 ego 再刷一次（12-08 20:41 起 ego 更新到新版、旧进程没重启，bootstrap 连不上，列表停了 14 小时）。
# 判断「更新了还跑旧版」：update_telemetry.json 的 lite_version（启动时写）≠ Application\Current 指向的版本目录（143 DSH 查证）。
# 防误伤：1 小时最多重启 1 次；有别的 ego-browser 命令在跑（自动付款/财务机器人可能正在用）就不重启，留给下一轮
function EgoVersions() {
    $run = ''; try { $run = [string](Get-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'Citro Labs\ego lite\update_telemetry.json') -Raw -Encoding utf8 | ConvertFrom-Json).lite_version } catch {}
    $cur = ''; try { $cur = Split-Path -Leaf ([string]@((Get-Item -LiteralPath (Join-Path $egoDir 'Current')).Target)[0]) } catch {}
    [pscustomobject]@{ running = $run; current = $cur }
}
function Restart-EgoIfStuck([string]$why) {
    $st = Join-Path $Base 'ego重启记录.json'
    $last = $null; try { $last = [datetime](Get-Content -LiteralPath $st -Raw -Encoding utf8 | ConvertFrom-Json).at } catch {}
    if ($last -and ((Get-Date) - $last).TotalMinutes -lt 60) { Say 'EGO_RESTART=skip 1 小时内已重启过'; return $false }
    $busy = @(Get-Process -Name 'ego-browser' -ErrorAction SilentlyContinue)
    if ($busy.Count) { Say ('EGO_RESTART=skip 有 ' + $busy.Count + ' 个 ego 命令在跑'); return $false }
    @{ at = (Get-Date -Format s); why = $why } | ConvertTo-Json | Set-Content -LiteralPath $st -Encoding utf8
    Get-Process -Name 'ego' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 5
    Start-Process -FilePath (Join-Path $egoDir 'ego.exe') -ArgumentList '--source-shortcut-location=desktop'
    Start-Sleep -Seconds 25
    Say ('EGO_RESTART=done ' + $why)
    return $true
}
function LatestFile([string]$Dir, [string]$Pattern) {
    $f = Get-ChildItem -LiteralPath $Dir -Filter $Pattern -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($f) { return $f.FullName } else { return $null }
}
function NewestList() { LatestFile (Join-Path $Base '原始') '案件清单-07-*.json' }

$ticket = $null; $held = $false; $resumed = $false
$run = [ordered]@{ at = (Get-Date).ToString('s'); mode = @(); results = @() }
if ($All) { $run.mode += 'All' }
if ($ListOnly) { $run.mode += 'ListOnly' }
if ($CompareOnly) { $run.mode += 'CompareOnly' }
if ($CaseNo) { $run.mode += ('CaseNo=' + $CaseNo) }
if ($Api) { $run.mode += 'Api' }

# ---------- 0. 取控制权（CompareOnly 也要票，保证与其它执行者串行） ----------
$st = Q @('status')
if ($st.code -eq 0) {
    $s = $st.text | ConvertFrom-Json
    if ($s.paused) { $r = Q @('resume'); if ($r.code -eq 0) { $resumed = $true; Say '控制队列已恢复（原为暂停）' } }
}
$rq = Q @('request', '管理岗', ('07初审一键 ' + ($run.mode -join ',')), '0')
if ($rq.code -ne 0 -or $rq.text -notmatch '^[a-f0-9]{32}$') { Say ('申请控制权失败: ' + $rq.text); exit 10 }
$ticket = $rq.text
$limit = (Get-Date).AddSeconds(90)
do { Q @('claim', $ticket) | Out-Null; if ($LASTEXITCODE -eq 0) { $held = $true; break }; Start-Sleep -Seconds 2 } while ((Get-Date) -lt $limit)
if (-not $held) { Say '控制权被占用，未开工'; Q @('cancel', $ticket) | Out-Null; exit 11 }
$ck = Q @('check', $ticket)
if ($ck.code -ne 0) { Say ('票据 check 非0: ' + $ck.text); exit 12 }

function Step-Check() {
    if (-not $held) { return $true }
    $c = Q @('check', $ticket)
    if ($c.code -ne 0) { Say ('票据失效，停止发新动作: ' + $c.text); return $false }
    return $true
}

# 333：判定版本 = 判断用的代码和规则表（规则引擎/单据规则/对比台 + 仓库 07初审\规则\*.json）的指纹。
# 改了规则 → 待办里老结论在本地用新规则重判（不进内网、不认图，一件几秒），不用等案子重跑
function Rule-Version() {
    try {
        $fs = @(@('规则引擎.py', '单据规则.py', '对比台-CLI.py') | ForEach-Object { Join-Path $Base $_ } | Where-Object { Test-Path -LiteralPath $_ })
        $rd = 'C:\Users\qzy\Desktop\智能体平台总工作区\工作区\理赔助手\自动理赔平台\工作流\01_自动理赔\07初审\规则'
        if (Test-Path -LiteralPath $rd) { $fs += @(Get-ChildItem -LiteralPath $rd -File -Filter '*.json' | Sort-Object Name | ForEach-Object { $_.FullName }) }
        return (($fs | ForEach-Object { (Get-FileHash -LiteralPath $_ -Algorithm MD5).Hash.Substring(0, 8) }) -join '')
    } catch { return '' }
}
$RuleVer = Rule-Version

function Do-Compare([string]$CaseNo) {
    $dir = Join-Path $Base ('原始\案件-' + $CaseNo)
    if (-not (Test-Path -LiteralPath $dir)) { return [pscustomobject]@{ ok = $false; msg = '无案件目录' } }
    $input = LatestFile $dir ('Ego-07-真实-*.json')
    if (-not $input) { return [pscustomobject]@{ ok = $false; msg = '无真实快照' } }
    $cliArgs = @($Cli, '--input', $input, '--out', $dir)
    $pairs = @(
        @('--extra', 'Ego-07-补采2-*.json'),
        @('--policy-occ', 'Ego-07-保单职业-*.json'),
        @('--images', 'Ego-07-影像-*.json'),
        @('--ocr', '影像OCR字段-*.json'),
        @('--material', '影像材料识别-*.json'),
        @('--expense', 'Ego-07-补充证据-*.json'),
        @('--invoices', '费用发票明细-*.json'),
        @('--docs', '单据识别-*.json')
    )
    foreach ($p in $pairs) {
        $f = LatestFile $dir $p[1]
        if ($f) { $cliArgs += @($p[0], $f) }
    }
    Push-Location $Base
    try { $o = & $Py @cliArgs 2>&1 | Out-String; $code = $LASTEXITCODE } finally { Pop-Location }
    $resPath = Join-Path $dir '对比结果.json'
    if ($code -eq 0 -and (Test-Path -LiteralPath $resPath)) {
        if ($RuleVer) { try { [IO.File]::WriteAllText((Join-Path $dir '判定版本.txt'), $RuleVer, (New-Object System.Text.UTF8Encoding($false))) } catch {} }
        $r = Get-Content -LiteralPath $resPath -Raw -Encoding utf8 | ConvertFrom-Json
        $s = $r.统计
        return [pscustomobject]@{ ok = $true; msg = ('规则 {0}：命中 {1}、通过 {2}、待核 {3}、缺项 {4}' -f $s.规则总数, $s.命中, $s.通过, $s.待核, $s.缺项); ruleTotal = $s.规则总数; hit = $s.命中; pass = $s.通过; pending = $s.待核; missing = $s.缺项; conclusion = $r.结论 }
    }
    return [pscustomobject]@{ ok = $false; msg = ('对比失败 exit=' + $code + ' ' + $o.Trim()) }
}

# 影像 AI：两条路线共用。拉接口包（只为拿影像地址）→ 身份证本地 OCR → 费用/病历先脱敏再云识别（有 key 才跑）
# 产物：影像OCR字段-<号>.json、费用发票明细-<号>.json，Do-Compare 按文件名自动带上
function Pull-Bundle([string]$no) {
    # 093：拉接口包单独拿出来，页面路线在「取影像」之前先拉一次（092 反馈：0551/0592 取完影像后找不到详情页标签 NO_DETAIL_FOR_CASE）
    $bundle = Join-Path (Join-Path $Base ('原始\案件-' + $no)) ('接口包-' + $no + '.json')
    $o = Ego $ApiMjs
    if ([regex]::Match($o.text, 'API_OK=(\S+)').Groups[1].Value -ne $no) { Start-Sleep -Seconds 3; $o = Ego $ApiMjs }   # 017 反馈：2/5 件没取到，再试一次
    $api = ($o.text -replace '(?s).*API_OK=', 'API_OK=').Trim()
    if ([regex]::Match($o.text, 'API_OK=(\S+)').Groups[1].Value -ne $no -or -not (Test-Path -LiteralPath $bundle)) {
        return [pscustomobject]@{ ok = $false; api = $api; note = ('接口包未取到 exit=' + $o.code + ' ' + (($o.text -split "`n") | Where-Object { $_ -match 'NO_' } | Select-Object -Last 1)) }
    }
    return [pscustomobject]@{ ok = $true; api = $api; note = '' }
}

# 259：内网写操作做完要回读核对——数接口包里「补充资料」类有几张图（情况说明传完要多一张才算真传上了）
function Count-Supp([string]$no) {
    try {
        $b = Get-Content -LiteralPath (Join-Path $Base ('原始\案件-' + $no + '\接口包-' + $no + '.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
        $n = 0
        foreach ($it in @($b.images.data.subInfo)) {
            if ([string]$it.subTypeName -match '补充') { foreach ($o in @($it.otherInfos)) { $n += @($o.urlInfos).Count } }
        }
        return $n
    } catch { return -1 }
}

function Do-ImageAI([string]$no, $pre = $null) {
    $dir = Join-Path $Base ('原始\案件-' + $no)
    $bundle = Join-Path $dir ('接口包-' + $no + '.json')
    $r = [ordered]@{ ok = $false; api = ''; note = @() }
    # 093：前面已拉成功就不再拉；没拉过或前面没拉到，这里再拉一次（老顺序兜底）
    $p = $(if ($pre -and $pre.ok) { $pre } else { Pull-Bundle $no })
    $r.api = $p.api
    if (-not $p.ok) { $r.note += $p.note; return [pscustomobject]$r }
    $r.ok = $true
    if ($SkipImages) { return [pscustomobject]$r }
    if (Test-Path -LiteralPath $OcrPy) {
        # 本地：身份证 + 费用/事故/病历逐页分类、发票抠金额（资料不出本机）
        $x = & $OcrPy $OcrScript --input $bundle --out $dir 2>&1 | Out-String
        $r.note += (($x -split "`n") | Where-Object { $_ -match '^(DOC_OK|OCR_OK|NO_)' } | ForEach-Object { $_.Trim() })
        # 云端：只有加 -Cloud 才跑（先脱敏再发平台接口设置里的图片模型），结果覆盖本地的单据识别
        if ($Cloud) {
            $y = & $OcrPy $CloudScript --input $bundle --out $dir --settings (Join-Path $Root '工作区\理赔助手\自动理赔平台\数据\settings.json') 2>&1 | Out-String
            $r.note += ('云识别：' + (($y.Trim() -split "`n") | Select-Object -Last 1))
        }
    } else { $r.note += '未找到 OCR 环境，跳过影像识别' }
    return [pscustomobject]$r
}

function Do-ApiCompare([string]$no) {
    $ai = Do-ImageAI $no
    if (-not $ai.ok) { return [pscustomobject]@{ ok = $false; msg = ('接口拉取失败：' + ($ai.note -join '；')) } }
    $dir = Join-Path $Base ('原始\案件-' + $no)
    $extra = @()
    $f = Join-Path $dir ('影像OCR字段-' + $no + '.json'); if (Test-Path -LiteralPath $f) { $extra += @('--ocr', $f) }
    $f = Join-Path $dir ('费用发票明细-' + $no + '.json'); if (Test-Path -LiteralPath $f) { $extra += @('--invoices', $f) }
    $f = Join-Path $dir ('单据识别-' + $no + '.json'); if (Test-Path -LiteralPath $f) { $extra += @('--docs', $f) }
    $out = & $Py $ApiPy --input (Join-Path $dir ('接口包-' + $no + '.json')) --out $dir @extra 2>&1 | Out-String
    $resPath = Join-Path $dir '对比结果.json'
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $resPath)) { return [pscustomobject]@{ ok = $false; msg = ('接口对比失败 ' + $out.Trim()) } }
    $r = Get-Content -LiteralPath $resPath -Raw -Encoding utf8 | ConvertFrom-Json
    $s = $r.统计
    return [pscustomobject]@{ ok = $true; msg = ('接口路线 规则 {0}：命中 {1}、通过 {2}、待核 {3}、缺项 {4}；{5}；{6}' -f $s.规则总数, $s.命中, $s.通过, $s.待核, $s.缺项, $ai.api, ($ai.note -join '；')); ruleTotal = $s.规则总数; hit = $s.命中; pass = $s.通过; pending = $s.待核; missing = $s.缺项; conclusion = $r.结论 }
}

function Do-Case([string]$no) {
    $dir = Join-Path $Base ('原始\案件-' + $no)
    $rec = [ordered]@{ case_no = $no; at = (Get-Date).ToString('s'); steps = @() }
    if ($CompareOnly -and -not (Test-Path -LiteralPath $dir)) {
        Say ('跳过 ' + $no + '：无案件目录（未采集过）')
        $rec.ok = $false
        $rec.steps += [ordered]@{ step = 'compare'; ok = $false; msg = '无案件目录' }
        return $rec
    }
    Say ('== 案件 ' + $no + ' 开始 ==')
    try {
        if (-not $CompareOnly) {
            if (-not (Step-Check)) { throw 'TICKET_LOST' }
            [IO.File]::WriteAllText((Join-Path $Base '_请求-打开案件.json'), (@{ case_no = $no; at = (Get-Date).ToString('s') } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
            Remove-Item Env:\EGO_SPACE_ID -ErrorAction SilentlyContinue
            Prog '打开案件'
            $o1 = Ego $OpenMjs
            $rec.steps += [ordered]@{ step = 'open'; code = $o1.code; out = $o1.text }
            if ($o1.code -ne 0) {
                $tail = (($o1.text -split "`n") | Select-Object -Last 3) -join ' | '
                $rec.ok = $false
                if ($o1.code -eq 5 -and $o1.text -match 'CASE_NOT_FOUND_IN_LIST') {
                    # 066：清单抓完到开跑之间这件已被办走/领走，不算失败，记「已不在待办」跳过
                    $rec.gone = $true
                    Say ('案件 ' + $no + ' 已不在初审列表（可能已办走），跳过')
                } else { Say ('打开案件失败 exit=' + $o1.code + ' ' + $tail) }
                return $rec
            }
            Say '打开案件 OK'
            if (-not (Step-Check)) { throw 'TICKET_LOST' }
            if ($Api) {
                $cmp = Do-ApiCompare $no
                $rec.steps += [ordered]@{ step = 'api'; ok = $cmp.ok; msg = $cmp.msg }
                $rec.compare = $cmp
                $rec.ok = [bool]$cmp.ok
                if ($cmp.ok) { Say ('接口对比 OK：' + $cmp.msg + ' → ' + $cmp.conclusion) } else { Say $cmp.msg }
                return $rec
            }
            $capReq = @{ case_no = $no; at = (Get-Date).ToString('s') }
            $openInfoPath = Join-Path $Base '原始\_open_case_last.json'
            if (Test-Path -LiteralPath $openInfoPath) {
                try {
                    $oi = Get-Content -LiteralPath $openInfoPath -Raw -Encoding utf8 | ConvertFrom-Json
                    if ($oi.detail_url) { $capReq.detail_url = $oi.detail_url }
                } catch { }
            }
            [IO.File]::WriteAllText((Join-Path $Base '_请求-采集.json'), ($capReq | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
            Prog '采集页面'
            $o2 = Ego $CapMjs
            $rec.steps += [ordered]@{ step = 'capture'; code = $o2.code; out = $o2.text }
            $got = [regex]::Match($o2.text, 'CASE=(\S+)').Groups[1].Value
            if ($o2.code -ne 0 -or $got -ne $no) { $why = (($o2.text -split "`n") | Where-Object { $_ -match 'CASE_MISMATCH|NO_CURRENT_DETAIL_PAGE|登记字段 \d/7' } | Select-Object -Last 2) -join ' | '; Say ('采集失败 exit=' + $o2.code + ' got=' + $got + ' ' + $why); $rec.ok = $false; return $rec }   # 331：带上采集自己说的原因
            Say '采集 OK（4 个 JSON）'
            # 277：用户批 0737/0723「身故理赔不需要你处理，再有打开以后什么都没得案子或者明确理赔类型是身故的，就跳过」——
            # 采集完看理赔类型：勾了身故、或者理赔类型和保单险种都是空的（页面什么都没有），后面认图、对比、内网改动都不做
            $ex = LatestFile $dir 'Ego-07-补采2-*.json'
            if ($ex) {
                try {
                    $xj = Get-Content -LiteralPath $ex -Raw -Encoding UTF8 | ConvertFrom-Json
                    $kinds = @($xj.claim_checked | ForEach-Object { [string]$_ })
                    $why = ''
                    if (($kinds -join ' ') -match '身故') { $why = '理赔类型是身故' }
                    elseif ($kinds.Count -eq 0 -and @($xj.policies).Count -eq 0) { $why = '打开后理赔类型、保单险种都是空的' }
                    if ($why) {
                        Say ('跳过 ' + $no.Substring([Math]::Max(0, $no.Length - 4)) + '：' + $why + '（用户说这种不进自动初审）')
                        $rec.ok = $true; $rec.skipped = $why
                        # 记个标记，批量跑（-All）下一轮就不再打开它（不然没有对比结果，每轮都重跑）
                        [IO.File]::WriteAllText((Join-Path $dir '跳过.json'), (@{ why = $why; at = (Get-Date).ToString('s') } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                        $rec.steps += [ordered]@{ step = 'skip'; ok = $true; msg = $why }
                        return $rec
                    }
                } catch { }
            }
            # 把整页列表并入快照（本案行置首、补分页总数），C-分页 才能核对覆盖
            $patchOut = & $Py (Join-Path $Base '07初审-补列表快照.py') --base $Base --case $no 2>&1 | Out-String
            $rec.steps += [ordered]@{ step = 'list_snapshot'; code = $LASTEXITCODE; out = $patchOut.Trim() }
            if ($LASTEXITCODE -eq 0) { Say '列表快照已并入（分页总数）' } else { Say '列表快照未并入（C-分页 记待核）' }
            if (-not $SkipImages) {
                if (-not (Step-Check)) { throw 'TICKET_LOST' }
                Prog '拉接口包'
                $pre = Pull-Bundle $no   # 093：趁初审详情页标签还在先拉；没拉到不中断，认图前再拉一次
                $rec.steps += [ordered]@{ step = 'api_pull'; ok = $pre.ok; msg = $(if ($pre.ok) { $pre.api } else { $pre.note }) }
                if (-not $pre.ok) { Say ('接口包先拉没拿到（认图前再试）：' + $pre.note) }
                [IO.File]::WriteAllText((Join-Path $Base '_请求-影像.json'), (@{ case_no = $no; at = (Get-Date).ToString('s') } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                Prog '取影像'
                $o3 = Ego $ImgMjs
                $rec.steps += [ordered]@{ step = 'images'; code = $o3.code; out = $o3.text }
                $imgOk = [regex]::Match($o3.text, 'IMG_OK=(\S+)').Groups[1].Value
                if ($imgOk -eq $no) { Say '影像清单 OK' } else { Say ('影像清单未取到 exit=' + $o3.code + '（继续，材料项记待核）') }
                # 页面路线也接影像 AI：页面采集负责 29 条规则的数据，接口包只用来拿影像地址
                Prog '认图（一页十几秒）'
                $ai = Do-ImageAI $no $pre
                $rec.steps += [ordered]@{ step = 'image_ai'; ok = $ai.ok; msg = ($ai.note -join '；') }
                Say ('影像 AI：' + ($ai.note -join '；'))
            }
        }
        if (-not (Step-Check)) { throw 'TICKET_LOST' }
        Prog '对比判断'
        $cmp = Do-Compare $no
        $rec.steps += [ordered]@{ step = 'compare'; ok = $cmp.ok; msg = $cmp.msg }
        if ($cmp.ok) {
            # 251：机器自查（页码页没认出、转正后认不清、说缺检查却有检查报告…），写 自查.json 给主脑/DSH 看，不用等用户发现
            $sc = (& $Py (Join-Path $Base '自查.py') $dir --write 2>&1 | Out-String)
            $sline = @(($sc -split "`n") | Where-Object { $_ -match '^SELF_DONE' } | Select-Object -Last 1)[0]
            if ($sline) { $rec.steps += [ordered]@{ step = 'self_check'; ok = ($sline -match '高 0 条'); msg = $sline.Trim() } }
        }
        $rec.compare = $cmp
        $rec.ok = [bool]$cmp.ok
        if ($cmp.ok -and -not $CompareOnly -and ($SetSimple -or $SimpleProbe)) {
            # 071：页面还开着，按初审判断把案件类型改成简易（点圆点 → 修改 → 保存；绝不点提交）
            $isSimple = $false
            try {
                $res = Get-Content -LiteralPath (Join-Path $dir '对比结果.json') -Raw -Encoding UTF8 | ConvertFrom-Json
                $r1 = @($res.'规则' | Where-Object { $_.'编号' -eq 'R1' -and $_.'案件类型' })[0]
                $isSimple = [bool]($r1 -and ([string]$r1.'案件类型') -match '简易')
            } catch { }
            if ($SimpleProbe -or $isSimple) {
                $sreq = @{ case_no = $no; mode = $(if ($SimpleProbe) { 'probe' } else { 'apply' }) }
                [IO.File]::WriteAllText((Join-Path $Base '_请求-简易.json'), ($sreq | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                Prog '改成简易案件'
                $os = Ego $SimpleMjs 420   # 每步等转圈停；脚本里每步最多 3 分钟保底
                $line = @(($os.text -split "`n") | Where-Object { $_ -match '^SIMPLE_' } | Select-Object -Last 1)[0]
                if (-not $line) { $line = 'SIMPLE_FAIL 没输出（exit=' + $os.code + '）' }
                $rec.steps += [ordered]@{ step = 'set_simple'; ok = [bool]($line -match '^SIMPLE_(OK|SKIP|PROBE)'); msg = $line }
                Say ('案件类型：' + $line)
            }
        }
        if ($cmp.ok -and -not $CompareOnly -and $FixOcc) {
            # 228：对比结果 C-职业-1 给了「改职业」→ 理赔层职业改成保单层的。395：客户信息、申请人信息两个框各改各的，见规则的「改职业框」；改过的规则里自己认，不会再给
            $code = ''; $boxes = $null
            try {
                $res = Get-Content -LiteralPath (Join-Path $dir '对比结果.json') -Raw -Encoding UTF8 | ConvertFrom-Json
                $occ = @($res.'规则' | Where-Object { $_.'编号' -eq 'C-职业-1' })[0]
                $boxes = $occ.'改职业框'
                if ($boxes) { $code = @($boxes.PSObject.Properties | ForEach-Object { $_.Name + '=' + $_.Value }) -join '，' }
            } catch { }
            if ($code) {
                [IO.File]::WriteAllText((Join-Path $Base '_请求-改职业.json'), (@{ case_no = $no; boxes = $boxes; mode = 'apply' } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                Prog ('改理赔层职业 ' + $code)
                $oo = Ego $OccMjs 420
                $oline = @(($oo.text -split "`n") | Where-Object { $_ -match '^OCC_' } | Select-Object -Last 1)[0]
                if (-not $oline) { $oline = 'OCC_FAIL 没输出（exit=' + $oo.code + '）' }
                if ($oline -match '^OCC_(OK|SKIP)') {
                    [IO.File]::WriteAllText((Join-Path $dir '已改职业.json'), (@{ at = (Get-Date).ToString('o'); code = $code; boxes = $boxes } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                    $null = Do-Compare $no
                }
                $rec.steps += [ordered]@{ step = 'fix_occ'; ok = [bool]($oline -match '^OCC_(OK|SKIP)'); msg = $oline }
                Say ('改职业：' + $oline)
            }
        }
        if ($cmp.ok -and -not $CompareOnly -and $FixOcc -and -not (Test-Path -LiteralPath (Join-Path $dir '已改出险原因.json'))) {
            # 380：出险原因客户选成「自杀/自伤」= 选错（用户 12-23：平台能改过来）→ 按事故描述改成疾病/意外，修改+保存，不提交
            $cz = ''
            try { $cz = [string]@((Get-Content -LiteralPath (Join-Path $dir '对比结果.json') -Raw -Encoding UTF8 | ConvertFrom-Json).'规则' | Where-Object { $_.'编号' -eq 'R5' })[0].'改出险原因' } catch { }
            if ($cz -match '^[12]$') {
                [IO.File]::WriteAllText((Join-Path $Base '_请求-改职业.json'), (@{ case_no = $no; code = $cz; label = '出险原因'; mode = 'apply' } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                Prog '改出险原因'
                $oc = Ego $OccMjs 420
                $cline = @(($oc.text -split "`n") | Where-Object { $_ -match '^OCC_' } | Select-Object -Last 1)[0]
                if (-not $cline) { $cline = 'OCC_FAIL 没输出（exit=' + $oc.code + '）' }
                if ($cline -match '^OCC_OK') {
                    [IO.File]::WriteAllText((Join-Path $dir '已改出险原因.json'), (@{ at = (Get-Date).ToString('o'); code = $cz } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                    $null = Do-Compare $no
                }
                $rec.steps += [ordered]@{ step = 'fix_cause'; ok = [bool]($cline -match '^OCC_(OK|SKIP)'); msg = $cline }
                Say ('改出险原因：' + $cline)
            }
        }
        if ($cmp.ok -and -not $CompareOnly -and $FixOcc -and -not (Test-Path -LiteralPath (Join-Path $dir '已改地址.json'))) {
            # 433：理赔层地址写重复、缺门牌、前后不一致 → 按规则 C-地址-1 算好的第四、第五段改（用户 12-24 授权），修改+保存，不提交
            $ad = $null
            try { $ad = @((Get-Content -LiteralPath (Join-Path $dir '对比结果.json') -Raw -Encoding UTF8 | ConvertFrom-Json).'规则' | Where-Object { $_.'编号' -eq 'C-地址-1' })[0] } catch { }
            if ($ad -and @($ad.'改地址'.PSObject.Properties).Count -gt 0) {
                [IO.File]::WriteAllText((Join-Path $Base '_请求-改职业.json'), (@{ case_no = $no; label = '联系地址'; boxes = $ad.'改地址'; from = $ad.'原地址'; mode = 'apply' } | ConvertTo-Json -Depth 5), (New-Object System.Text.UTF8Encoding($false)))
                Prog '改理赔层地址'
                $oa = Ego $OccMjs 420
                $aline = @(($oa.text -split "`n") | Where-Object { $_ -match '^OCC_' } | Select-Object -Last 1)[0]
                if (-not $aline) { $aline = 'OCC_FAIL 没输出（exit=' + $oa.code + '）' }
                if ($aline -match '^OCC_(OK|SKIP)') {
                    [IO.File]::WriteAllText((Join-Path $dir '已改地址.json'), (@{ at = (Get-Date).ToString('o'); boxes = $ad.'改地址'; from = $ad.'原地址' } | ConvertTo-Json -Depth 5), (New-Object System.Text.UTF8Encoding($false)))
                    $null = Do-Compare $no
                }
                $rec.steps += [ordered]@{ step = 'fix_addr'; ok = [bool]($aline -match '^OCC_(OK|SKIP)'); msg = $aline }
                Say ('改地址：' + $aline)
            }
        }
        if ($cmp.ok -and -not $CompareOnly -and $Statement) {
            # 223：要不要、填什么都由 情况说明生成.py --from-case 判断（已传过/不缺就 SM_SKIP）
            $sm = (& $Py $StmtPy --from-case $dir --sign-from $SignFrom 2>&1 | Out-String)
            $sline = @(($sm -split "`n") | Where-Object { $_ -match '^SM_' } | Select-Object -Last 1)[0]
            if (-not $sline) { $sline = 'SM_FAIL 没输出' }
            $sline = $sline.Trim()
            if ($sline -match '^SM_OK=(.+)$') {
                $jpg = $Matches[1].Trim()
                $suppBefore = Count-Supp $no
                [IO.File]::WriteAllText((Join-Path $Base '_请求-传情况说明.json'), (@{ case_no = $no; mode = 'full'; file = $jpg } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                Prog '传情况说明'
                $ou = Ego $StmtMjs 420
                $uline = @(($ou.text -split "`n") | Where-Object { $_ -match '^UP_' } | Select-Object -Last 1)[0]
                if (-not $uline) { $uline = 'UP_FAIL 没输出（exit=' + $ou.code + '）' }
                if ($uline -match '^UP_OK') {
                    # 259：服务器说成功不算数——重拉接口包，补充资料类要真多出图才算传上了
                    $null = Pull-Bundle $no
                    $suppAfter = Count-Supp $no
                    if ($suppBefore -ge 0 -and $suppAfter -le $suppBefore) { $uline = ('UP_FAIL 服务器回成功但案件影像里补充资料没多（前 ' + $suppBefore + ' 张、后 ' + $suppAfter + ' 张）') }
                    else { $uline = $uline + ('（回读核对：补充资料 ' + $suppBefore + '→' + $suppAfter + ' 张）') }
                }
                if ($uline -match '^UP_OK') {
                    # 标记：以后不再传；重跑对比时 C-材料-关系 认作已附情况说明
                    [IO.File]::WriteAllText((Join-Path $dir '已传情况说明.json'), (@{ at = (Get-Date).ToString('o'); file = (Split-Path $jpg -Leaf) } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                    $null = Do-Compare $no
                }
                $rec.steps += [ordered]@{ step = 'statement'; ok = [bool]($uline -match '^UP_OK'); msg = $uline }
                Say ('情况说明：' + $uline)
            } elseif ($sline -notmatch '^SM_SKIP') {
                $rec.steps += [ordered]@{ step = 'statement'; ok = $false; msg = $sline }
                Say ('情况说明：' + $sline)
            }
        }
        if ($cmp.ok -and -not $CompareOnly -and $Dedupe) {
            # 197：放在最后——删重复影像会把这个页签切到影像页，回列表靠 finally 里的 BackMjs
            $dups = @()
            try { $dups = @((Get-Content -LiteralPath (Join-Path $dir '重复影像.json') -Raw -Encoding UTF8 | ConvertFrom-Json).'重复' | Where-Object { $_.url -and $_.'同于url' }) } catch { }
            if ($dups.Count -gt 0) {
                [IO.File]::WriteAllText((Join-Path $Base '_请求-删重复.json'), (@{ case_no = $no; mode = 'apply' } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                Prog ('删重复影像 ' + $dups.Count + ' 页')
                $od = Ego $DedupMjs 600
                $line = @(($od.text -split "`n") | Where-Object { $_ -match '^DEL_' } | Select-Object -Last 1)[0]
                if (-not $line) { $line = 'DEL_FAIL 没输出（exit=' + $od.code + '）' }
                $rec.steps += [ordered]@{ step = 'dedupe'; ok = [bool]($line -match '^DEL_(OK|SKIP)'); msg = $line }
                Say ('删重复影像：' + $line.Substring(0, [Math]::Min(200, $line.Length)))
            }
        }
        $recPath = Join-Path $dir ('运行记录-' + (Get-Date).ToString('yyyyMMdd-HHmmss') + '.json')
        $rec | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $recPath -Encoding utf8
        if ($cmp.ok) { Say ('对比 OK：' + $cmp.msg + ' → ' + $cmp.conclusion) } else { Say ('对比失败：' + $cmp.msg) }
        return $rec
    } finally {
        # 无论成败都把页签导航回列表，保证下一案还能按立案号找
        if (-not $CompareOnly) { try { $null = Ego $BackMjs } catch { } }
    }
}

$results = @()
try {
    # ---------- 1. 只刷列表 ----------
    if ($ListOnly) {
        if (-not (Step-Check)) { throw 'TICKET_LOST' }
        $o = Ego $ListMjs 300
        Say ('列表刷新 exit=' + $o.code)
        if ($o.code -ne 0) {
            $v = EgoVersions
            $stale = $v.running -and $v.current -and ($v.running -ne $v.current)
            if ($stale -or $o.code -eq 5 -or $o.text -match 'bootstrap') {
                $why = if ($stale) { 'ego 已更新到 ' + $v.current + '，跑的还是 ' + $v.running } else { '连不上 ego（exit=' + $o.code + '）' }
                if (Restart-EgoIfStuck $why) { $o = Ego $ListMjs 300; Say ('重启 ego 后列表刷新 exit=' + $o.code) }
            }
        }
        $o.text -split "`n" | Where-Object { $_ -match 'LIST_' } | ForEach-Object { Say $_.Trim() }
    }
    # ---------- 2. 定案件范围 ----------
    $targets = @()
    $rejudge = @()
    if ($All) {
        $lf = NewestList
        if (-not $lf) {
            Say '没有案件清单，先刷新列表'
            $o = Ego $ListMjs
            $o.text -split "`n" | Where-Object { $_ -match 'LIST_FILE=' } | ForEach-Object { $lf = ($_ -replace '^LIST_FILE=', '').Trim() }
        }
        if (-not $lf) { Say '案件清单不可得，无法批量'; }
        else {
            $lst = Get-Content -LiteralPath $lf -Raw -Encoding utf8 | ConvertFrom-Json
            # 274：用户说不要进自动初审的件（12-15 批 0723：身故理赔是他自己录的）——全号写在 平台\数据\自动初审.json 的 skipCases（本机、不进 git）
            $skip = @()
            try { $skip = @((Get-Content -LiteralPath 'C:\Users\qzy\Desktop\智能体平台总工作区\工作区\理赔助手\自动理赔平台\数据\自动初审.json' -Raw -Encoding UTF8 | ConvertFrom-Json).skipCases) } catch {}
            # 280：认图代码改过后，还在待办、但是老版本认的案子也重跑（0731：老结果没票号字段，删重复抓不到重复发票）——新案子排前面
            $ver = ''
            try { $ver = ((& $OcrPy (Join-Path $Base '影像识别.py') --version 2>$null) | Select-Object -Last 1).Trim() } catch {}
            $stale = @()
            $rejudge = @()
            $refetch = ''
            foreach ($c in $lst.cases) {
                if (-not $c.case_no) { continue }
                if ($skip -contains [string]$c.case_no) { Say ('跳过 ' + ([string]$c.case_no).Substring([Math]::Max(0, ([string]$c.case_no).Length - 4)) + '（用户说不进自动初审）'); continue }
                $dir = Join-Path $Base ('原始\案件-' + $c.case_no)
                $done = (Test-Path -LiteralPath (Join-Path $dir '对比结果.json')) -or (Test-Path -LiteralPath (Join-Path $dir '跳过.json'))   # 277：身故/空案子跳过过的不再开
                if ($done -and -not $Force) {
                    $sk = Test-Path -LiteralPath (Join-Path $dir '跳过.json')
                    $dj = LatestFile $dir '单据识别-*.json'
                    if ($ver -and -not $sk -and $dj) {
                        $old = ''
                        try { $old = [string](Get-Content -LiteralPath $dj -Raw -Encoding UTF8 | ConvertFrom-Json).'认图版本' } catch {}
                        # 同一版本只重跑一次（重跑没认成功也不再排，免得每轮都排它）
                        $mk = Join-Path $dir '重跑版本.json'
                        $tried = ''
                        try { $tried = [string](Get-Content -LiteralPath $mk -Raw -Encoding UTF8 | ConvertFrom-Json).ver } catch {}
                        if ($old -ne $ver -and $tried -ne $ver) { $stale += $c.case_no }
                    }
                    if ($RuleVer -and -not $sk -and (Test-Path -LiteralPath (Join-Path $dir '对比结果.json'))) {
                        $jv = ''
                        try { $jv = (Get-Content -LiteralPath (Join-Path $dir '判定版本.txt') -Raw -Encoding UTF8).Trim() } catch {}
                        if ($jv -ne $RuleVer) { $rejudge += $c.case_no }
                    }
                    continue
                }
                $targets += $c.case_no
            }
            # 362：已不在待办、还留在本机的件也重判——工作台上能看到，旧说法（基本通过但信息不全）会一直挂着（DSH 350：18 条）；待办的排前面
            if ($RuleVer) {
                foreach ($d in @(Get-ChildItem -LiteralPath (Join-Path $Base '原始') -Directory -Filter '案件-*' -ErrorAction SilentlyContinue)) {
                    $no = $d.Name.Substring(3)
                    if (-not $no -or $rejudge -contains $no -or $targets -contains $no) { continue }
                    if ((Test-Path -LiteralPath (Join-Path $d.FullName '跳过.json')) -or -not (Test-Path -LiteralPath (Join-Path $d.FullName '对比结果.json'))) { continue }
                    $jv = ''
                    try { $jv = (Get-Content -LiteralPath (Join-Path $d.FullName '判定版本.txt') -Raw -Encoding UTF8).Trim() } catch {}
                    if ($jv -ne $RuleVer) { $rejudge += $no }
                }
            }
            # 363：险种没采全的（一直在加载/明细表为空/打不开/没读全）自动补采：不重新认图、一轮 1 件、隔 10 分钟、最多 3 次
            # 377：原来「没有新案的轮次才做」，白天一直来新案就一直轮不上（0849）——补一件只要 50 秒，有新案也先补
            foreach ($c in $lst.cases) {
                $no = [string]$c.case_no
                if (-not $no -or $skip -contains $no -or $targets -contains $no) { continue }
                $dir = Join-Path $Base ('原始\案件-' + $no)
                $xf = LatestFile $dir 'Ego-07-补采2-*.json'
                if (-not $xf -or (Test-Path -LiteralPath (Join-Path $dir '跳过.json'))) { continue }
                $miss = ''
                try { $miss = @((Get-Content -LiteralPath $xf -Raw -Encoding UTF8 | ConvertFrom-Json).missing) -join '；' } catch {}
                if ($miss -notmatch '险种表|险种明细|保单 \S+ 打不开') { continue }
                $mk = Join-Path $dir '险种补采.json'
                $n = 0; $at = [datetime]::MinValue
                try { $m = Get-Content -LiteralPath $mk -Raw -Encoding UTF8 | ConvertFrom-Json; $n = [int]$m.n; $at = [datetime]$m.at } catch {}
                if ($n -ge 3 -or ((Get-Date) - $at).TotalMinutes -lt 10) { continue }
                [IO.File]::WriteAllText($mk, (@{ n = $n + 1; at = (Get-Date).ToString('s'); why = $miss } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                Say ('险种没采全，补采 ' + $no.Substring([Math]::Max(0, $no.Length - 4)) + '（第 ' + ($n + 1) + ' 次，不重新认图）：' + $miss)
                $targets = @($no) + @($targets); $refetch = $no
                break
            }
            if ($stale.Count) {
                Say ('老版本认图、还在待办的 ' + $stale.Count + ' 件排在后面重跑')
                # 322：老件重跑一轮最多 1 件、有新案的轮次不排——重跑一件要整件进内网重采重认，排满一轮会跑一个多小时，
                # 列表刷不了、新案等着、和自动付款抢 ego（用户 12-16 下午：40 分钟没结果/列表 1.9 小时没刷新/付款 exit 1 轮番报）
                $room = if ($targets.Count -gt 0) { 0 } else { 1 }
                foreach ($s in @($stale | Select-Object -First $room)) {
                    [IO.File]::WriteAllText((Join-Path (Join-Path $Base ('原始\案件-' + $s)) '重跑版本.json'), (@{ ver = $ver; at = (Get-Date).ToString('s') } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
                    $targets += $s
                }
            }
            Say ('案件清单 ' + (Split-Path $lf -Leaf) + '：共 ' + $lst.cases.Count + ' 件，待跑 ' + $targets.Count + ' 件')
        }
    } elseif ($CaseNo) { $targets = @($CaseNo) }

    $pendingAll = $targets.Count
    if ($MaxCases -gt 0 -and $targets.Count -gt $MaxCases) { $targets = $targets[0..($MaxCases - 1)] }

    # 进度文件：平台工作台「自动初审」卡片读它显示「正在跑 第几件/共几件：立案号」（046）
    $prog = { param($i, $no) [ordered]@{ running = $true; index = $i; total = $targets.Count; pendingAll = $pendingAll; case_no = $no; at = (Get-Date).ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath $ProgFile -Encoding utf8 }
    $idx = 0
    foreach ($no in $targets) {
        $idx++
        try { & $prog $idx $no } catch {}
        $keep = $SkipImages; if ($refetch -and $no -eq $refetch) { $SkipImages = $true }
        try { $results += Do-Case $no } catch { Say ('案件 ' + $no + ' 中断：' + $_.Exception.Message); $results += [pscustomobject]@{ case_no = $no; ok = $false; msg = $_.Exception.Message } }
        $SkipImages = $keep
    }
    # 333：规则改过、还在待办的老结论本地重判（一轮最多 20 件；认图版本也过期的那件会整件重跑，不在这重判）
    $rj = @($rejudge | Where-Object { $targets -notcontains $_ } | Select-Object -First 20)
    if ($rj.Count) {
        Say ('规则改过，' + $rejudge.Count + ' 件老结论本地重判，本轮 ' + $rj.Count + ' 件')
        $rjOk = 0
        foreach ($no in $rj) {
            if (-not (Step-Check)) { break }
            try { $c2 = Do-Compare $no; if ($c2.ok) { $rjOk++ } else { try { [IO.File]::WriteAllText((Join-Path (Join-Path $Base ('原始\案件-' + $no)) '判定版本.txt'), $RuleVer, (New-Object System.Text.UTF8Encoding($false))) } catch {}; Say ('重判 ' + $no.Substring([Math]::Max(0, $no.Length - 4)) + ' 失败：' + $c2.msg) } } catch { Say ('重判中断：' + $_.Exception.Message) }
        }
        Say ('重判完 ' + $rjOk + '/' + $rj.Count + ' 件')
    }
    try { [ordered]@{ running = $false; total = $targets.Count; pendingAll = [Math]::Max(0, $pendingAll - $targets.Count); at = (Get-Date).ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Base '自动初审-进度.json') -Encoding utf8 } catch {}
    $run.results = $results
    $okN = @($results | Where-Object { $_.ok }).Count
    $goneN = @($results | Where-Object { $_.gone }).Count
    if ($targets.Count -gt 0) { Say ('本批完成：' + $okN + '/' + $targets.Count + ' 件成功' + $(if ($goneN) { '（另 ' + $goneN + ' 件已不在待办，跳过）' } else { '' })) }
} finally {
    if ($held -and $ticket) { Q @('release', $ticket) | Out-Null; Say '票据已交还' }
    if ($resumed) { Q @('pause') | Out-Null; Say '控制队列已恢复暂停' }
    $runPath = Join-Path $Base ('一键运行-' + (Get-Date).ToString('yyyyMMdd-HHmmss') + '.json')
    $run | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $runPath -Encoding utf8
    Write-Output ('RUN_FILE=' + $runPath)
}

if ($targets.Count -gt 0 -and -not $NoAlert -and (Test-Path -LiteralPath $Alert)) {
    $okN = @($results | Where-Object { $_.ok }).Count
    Start-Process -FilePath powershell -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', $Alert,
        '-Title', '07 初审一键完成', '-Message', ('成功 ' + $okN + '/' + $targets.Count + ' 件'), '-Seconds', '0') -WindowStyle Hidden
}
