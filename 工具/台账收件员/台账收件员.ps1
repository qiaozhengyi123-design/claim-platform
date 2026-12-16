# 台账收件员（164）：把平台收件夹里的登记整包写进用户开着的 WPS 台账，替代填表程序的「收件模式」
# - 必须 -MTA 跑：163 实测 STA 里连 WPS 会崩/连不上，MTA 能连。由同目录 启动台账收件员.vbs 后台静默拉起（开机启动也指向它）
# - 只管平台收件夹，不碰剪贴板；跟桌面填表程序共用写表锁（CaseClipboardAssistant_WriteLock），写表时互相排队
# - 写成功才挪进「已处理」；没写成留在收件夹，1 分钟后重试（中途被关也不丢件）；整包不全/不对挪进「有问题」
# - 只认 B 列后四位对上、且 A 列是空的或就是这个立案号的那一行，不覆盖别的案子
# - 日志、心跳在 数据\台账收件员\（不进仓库）；日志只记尾号，不记人名
# - 166（用户 12-10 定）：WPS 正在编辑单元格时读不到工作簿，就把台账窗口切到前台按一下 Enter 退出编辑，马上把前台还给原来的窗口
param([switch]$Once)
$ErrorActionPreference = 'Stop'
$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$Data = Join-Path $Root '数据\台账收件员'
New-Item -ItemType Directory -Force -Path $Data | Out-Null
function L([string]$m) {
    try { Add-Content -LiteralPath (Join-Path $Data ('日志-' + (Get-Date -Format 'yyyy-MM') + '.txt')) -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $m) -Encoding UTF8 } catch {}
}

if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne [Threading.ApartmentState]::MTA) { L '没用 -MTA 起，退出（请双击 启动台账收件员.vbs）'; exit 2 }
$created = $false
$single = New-Object Threading.Mutex($true, 'TaizhangShoujianyuan_Single', [ref]$created)
if (-not $created) { exit 0 }   # 已经有一份在跑
$writeLock = New-Object Threading.Mutex($false, 'CaseClipboardAssistant_WriteLock')

$Inbox = Join-Path $HOME 'Desktop\智能体平台总工作区\台账收件'
try { $c = Get-Content -LiteralPath (Join-Path $Root '数据\自动填表.json') -Raw -Encoding UTF8 | ConvertFrom-Json; if ($c.inbox) { $Inbox = [string]$c.inbox } } catch {}
$WbName = '新系统理赔登记.xlsx'
$SheetName = '立案台账'
$Fields = @('立案号', '出险人', '出险地点', '理赔类型', '案件类型', '投保人', '业务员')
$Cols = @{ '立案号' = 1; '出险人' = 5; '投保人' = 6; '出险地点' = 7; '案件类型' = 10; '理赔类型' = 11; '业务员' = 12 }
$nextTry = @{}
Add-Type -Namespace TZ -Name W -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
'@

function Clean($v) { if ($null -eq $v) { return '' }; return (([string]$v).Replace([char]0x3000, ' ') -replace '\s+', '') }
function Norm4($v) {
    $s = Clean $v
    if ($s -match '^\d+\.0$') { $s = $s.Substring(0, $s.Length - 2) }
    if ($s -match '^\d+$' -and $s.Length -lt 4) { $s = $s.PadLeft(4, '0') }
    return $s
}
function Parse([string]$t) {
    $d = @{}
    foreach ($ln in ($t -split "`r?`n")) {
        $i = $ln.IndexOf('='); if ($i -le 0) { continue }
        $k = Clean $ln.Substring(0, $i)
        if ($Fields -contains $k) { $d[$k] = Clean $ln.Substring($i + 1) }
    }
    return $d
}
function Check($d) {
    $bad = @()
    foreach ($f in $Fields) { if (-not $d[$f]) { $bad += ('缺' + $f) } }
    if ($d['立案号'] -and $d['立案号'] -notmatch '^LA\d{18}$') { $bad += '立案号格式不对' }
    foreach ($f in @('出险人', '投保人', '业务员')) { if ($d[$f] -and $d[$f] -notmatch '^[一-龥]{2,4}$') { $bad += ($f + '不像人名') } }
    if ($d['理赔类型'] -and @('医疗', '非医疗') -notcontains $d['理赔类型']) { $bad += '理赔类型不对' }
    if ($d['案件类型'] -and @('普通', '简易') -notcontains $d['案件类型']) { $bad += '案件类型不对' }
    return ($bad -join '、')
}
function Find-Workbook {
    $script:BlankNames = 0
    foreach ($prog in @('Ket.Application', 'Excel.Application', 'ET.Application')) {
        $app = $null
        try { $app = [Runtime.InteropServices.Marshal]::GetActiveObject($prog) } catch { continue }
        try {
            $n = [int]$app.Workbooks.Count
            for ($i = 1; $i -le $n; $i++) { $wb = $app.Workbooks.Item($i); $nm = [string]$wb.Name; if (-not $nm) { $script:BlankNames++ }; if ($nm -eq $WbName) { return $wb } }
        } catch { L ('读 ' + $prog + ' 的工作簿出错：' + $_.Exception.Message) }
    }
    return $null
}
function Set-Front([IntPtr]$h) {
    # 后台进程不能直接抢前台：先把自己的输入挂到当前前台窗口的线程上，再切（Windows 常用做法），切完马上解开
    $fg = [TZ.W]::GetForegroundWindow()
    $me = [TZ.W]::GetCurrentThreadId()
    $other = if ($fg -ne [IntPtr]::Zero) { [TZ.W]::GetWindowThreadProcessId($fg, [IntPtr]::Zero) } else { 0 }
    if ($other -and $other -ne $me) { [void][TZ.W]::AttachThreadInput($me, $other, $true) }
    try { [void][TZ.W]::BringWindowToTop($h); [void][TZ.W]::SetForegroundWindow($h) }
    finally { if ($other -and $other -ne $me) { [void][TZ.W]::AttachThreadInput($me, $other, $false) } }
    return ([TZ.W]::GetForegroundWindow() -eq $h)
}
function Exit-EditMode {
    $key = [IO.Path]::GetFileNameWithoutExtension($WbName)
    $win = Get-Process -Name wps, et -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero -and $_.MainWindowTitle -like ('*' + $key + '*') } | Select-Object -First 1
    if (-not $win) { L '想退出编辑：没找到标题带台账名的 WPS 窗口（台账可能不是当前标签页），不按 Enter'; return }
    $h = $win.MainWindowHandle
    if ([TZ.W]::IsIconic($h)) { L '想退出编辑：台账窗口最小化着，不按 Enter'; return }
    $prev = [TZ.W]::GetForegroundWindow()
    try {
        if (-not (Set-Front $h)) { L '想退出编辑：台账窗口没切到前台，不按 Enter（免得按到别的窗口）'; return }
        [TZ.W]::keybd_event(0x0D, 0, 0, [UIntPtr]::Zero); [TZ.W]::keybd_event(0x0D, 0, 2, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 400
        L '台账窗口切到前台按了一下 Enter 退出编辑'
    } finally {
        if ($prev -ne [IntPtr]::Zero -and $prev -ne $h) { [void](Set-Front $prev) }   # 马上把前台还回去
    }
}
function Write-Case($d) {
    $wb = Find-Workbook
    if (-not $wb -and $script:BlankNames) { Exit-EditMode; Start-Sleep -Milliseconds 300; $wb = Find-Workbook }
    # 165：WPS 正在编辑单元格时工作簿名字读出来是空的；166 起先按 Enter 退出编辑再找一次，还不行就等下一分钟
    if (-not $wb -and $script:BlankNames) { throw 'WPS 里读不到工作簿名字（多半在编辑单元格），按 Enter 也没退出来，下一分钟再试' }
    if (-not $wb) { throw ('没找到开着的「' + $WbName + '」（台账要在 WPS 里打开）') }
    $ws = $wb.Worksheets.Item($SheetName)
    $no = $d['立案号']; $suffix = $no.Substring($no.Length - 4)
    $ur = $ws.UsedRange; $last = [int]$ur.Row + [int]$ur.Rows.Count + 50
    $bv = $ws.Range($ws.Cells.Item(3, 2), $ws.Cells.Item($last, 2)).Value2
    $av = $ws.Range($ws.Cells.Item(3, 1), $ws.Cells.Item($last, 1)).Value2
    $lo = $bv.GetLowerBound(0); $c0 = $bv.GetLowerBound(1); $ac0 = $av.GetLowerBound(1)
    $row = 0; $empty = 0; $taken = 0
    for ($i = $lo; $i -le $bv.GetUpperBound(0); $i++) {
        if ((Norm4 $bv[$i, $c0]) -ne $suffix) { continue }
        $a = Clean $av[$i, $ac0]
        if ($a -eq $no) { $row = 3 + $i - $lo; break }
        if (-not $a) { if (-not $empty) { $empty = 3 + $i - $lo } } else { $taken++ }
    }
    if (-not $row) { $row = $empty }
    if (-not $row) {
        if ($taken) { throw ('B 列后四位 ' + $suffix + ' 的行 A 列已是别的立案号，不覆盖') }
        throw ('B 列没找到后四位 ' + $suffix + '（台账里还没这一行）')
    }
    foreach ($f in $Fields) { $ws.Cells.Item($row, $Cols[$f]).Value2 = $d[$f] }
    foreach ($f in $Fields) { if ((Clean $ws.Cells.Item($row, $Cols[$f]).Value2) -ne (Clean $d[$f])) { throw ('写后核对不一致：' + $f) } }
    $saved = $false
    for ($k = 1; $k -le 4 -and -not $saved; $k++) { try { $wb.Save(); $saved = $true } catch { Start-Sleep -Milliseconds (400 * $k) } }
    if (-not $saved) { throw '已写进单元格但保存没成功（WPS 可能在自动保存/同步），下次重试会再写一遍' }
    return $row
}
function Move-To($f, [string]$sub) {
    $dir = Join-Path $Inbox $sub
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Move-Item -LiteralPath $f.FullName -Destination (Join-Path $dir ((Get-Date -Format 'yyyyMMdd-HHmmss-') + $f.Name)) -Force
}
function Process-File($f) {
    $tail = ''
    try { $t = [IO.File]::ReadAllText($f.FullName, [Text.Encoding]::UTF8) } catch { $nextTry[$f.Name] = (Get-Date).AddSeconds(30); return }
    if ($t -notmatch 'CLAIM_ASSISTANT_V1') { L ('不是登记整包，挪进 有问题：' + $f.Name); Move-To $f '有问题'; return }
    $d = Parse $t
    if ($d['立案号']) { $tail = $d['立案号'].Substring([Math]::Max(0, $d['立案号'].Length - 4)) }
    $bad = Check $d
    # 320：文件名是哪件，整包里的立案号就得是哪件（0764.txt 里装的是 0760，写错了行）
    if (-not $bad -and $f.BaseName -match '^LA\d{10,}$' -and $d['立案号'] -ne $f.BaseName) { $bad = '文件名是尾号' + $f.BaseName.Substring($f.BaseName.Length - 4) + '，整包立案号是尾号' + $tail }
    if ($bad) { L ('尾号' + $tail + ' 整包不全或不对（' + $bad + '），挪进 有问题'); Move-To $f '有问题'; return }
    $got = $false
    try { $got = $writeLock.WaitOne(20000) } catch [Threading.AbandonedMutexException] { $got = $true }
    if (-not $got) { L ('尾号' + $tail + ' 等写表锁 20 秒没等到，稍后再试'); $nextTry[$f.Name] = (Get-Date).AddSeconds(30); return }
    try {
        $row = Write-Case $d
        Move-To $f '已处理'
        $nextTry.Remove($f.Name)
        L ('尾号' + $tail + ' 已写进第 ' + $row + ' 行并保存')
    } catch {
        L ('尾号' + $tail + ' 没写成，1 分钟后重试：' + $_.Exception.Message)
        $nextTry[$f.Name] = (Get-Date).AddMinutes(1)
    } finally {
        $writeLock.ReleaseMutex()
        [GC]::Collect(); [GC]::WaitForPendingFinalizers()
    }
}

L ('台账收件员启动，收件夹：' + $Inbox + ($(if ($Once) { '（只处理一件就退出）' } else { '' })))
$lastBeat = [datetime]::MinValue
while ($true) {
    if (((Get-Date) - $lastBeat).TotalSeconds -ge 30) {
        try { Set-Content -LiteralPath (Join-Path $Data 'heartbeat.txt') -Value (Get-Date -Format s) -Encoding ASCII } catch {}
        $lastBeat = Get-Date
    }
    $files = @(); try { $files = @(Get-ChildItem -LiteralPath $Inbox -Filter '*.txt' -File -ErrorAction Stop | Sort-Object LastWriteTime) } catch {}
    foreach ($f in $files) {
        if ($nextTry.ContainsKey($f.Name) -and (Get-Date) -lt $nextTry[$f.Name]) { continue }
        Process-File $f
        break   # 一轮只处理一件
    }
    if ($Once) { break }
    Start-Sleep -Seconds 10
}
