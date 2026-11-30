<#
  理赔与保单信息核对台（GUI · 重新设计版）
  范围：仅保单层 / 理赔层信息对比；影像资料由独立模块处理。
#>
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$Base = 'C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比'
$Raw  = Join-Path $Base '原始'
$Py   = 'C:\Users\qzy\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
$Cli  = Join-Path $Base '对比台-CLI.py'
$script:WorkDir = $Raw
$script:CaseNo = ''

function Latest([string]$dir, [string]$pattern) {
    $f = Get-ChildItem -LiteralPath $dir -File -Filter $pattern -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($f) { $f.FullName } else { '' }
}
function IsAllowed([string]$id) {
    if ($id -like 'S-*') { return $true }
    if ($id -like 'B-*') { return $true }
    if ($id -eq 'C-分页' -or $id -eq 'C-职业-1') { return $true }
    if ($id -in @('R2', 'R3', 'R5', 'R6')) { return $true }
    return $false
}

$teal = [System.Drawing.Color]::FromArgb(13, 91, 99)
$redBg = [System.Drawing.Color]::FromArgb(185, 28, 28)
$muted = [System.Drawing.Color]::FromArgb(71, 85, 105)
$fontUI = New-Object System.Drawing.Font('Microsoft YaHei', 10)
$fontTitle = New-Object System.Drawing.Font('Microsoft YaHei', 14, [System.Drawing.FontStyle]::Bold)
$fontSec = New-Object System.Drawing.Font('Microsoft YaHei', 10.5, [System.Drawing.FontStyle]::Bold)
$fontCell = New-Object System.Drawing.Font('Microsoft YaHei', 10)

$form = New-Object System.Windows.Forms.Form
$form.Text = '理赔与保单信息核对台'
$form.Size = New-Object System.Drawing.Size(1300, 960)
$form.StartPosition = 'CenterScreen'
$form.Font = $fontUI
$form.BackColor = 'White'

# ===== 顶栏（压缩）=====
$header = New-Object System.Windows.Forms.Panel
$header.Location = New-Object System.Drawing.Point(0, 0)
$header.Size = New-Object System.Drawing.Size(1294, 56)
$header.BackColor = $teal
$form.Controls.Add($header)

$title = New-Object System.Windows.Forms.Label
$title.Text = '理赔与保单信息核对台'
$title.ForeColor = 'White'
$title.Font = $fontTitle
$title.Location = New-Object System.Drawing.Point(20, 14)
$title.Size = New-Object System.Drawing.Size(360, 28)
$header.Controls.Add($title)

$caseText = New-Object System.Windows.Forms.Label
$caseText.Text = '案件：—'
$caseText.ForeColor = 'White'
$caseText.Font = New-Object System.Drawing.Font('Microsoft YaHei', 12, [System.Drawing.FontStyle]::Bold)
$caseText.Location = New-Object System.Drawing.Point(430, 16)
$caseText.Size = New-Object System.Drawing.Size(560, 26)
$caseText.TextAlign = 'MiddleLeft'
$header.Controls.Add($caseText)

$btnRead = New-Object System.Windows.Forms.Button
$btnRead.Text = '读取当前案件'
$btnRead.Font = New-Object System.Drawing.Font('Microsoft YaHei', 11)
$btnRead.Location = New-Object System.Drawing.Point(1120, 10)
$btnRead.Size = New-Object System.Drawing.Size(156, 36)
$btnRead.BackColor = [System.Drawing.Color]::FromArgb(209, 250, 229)
$btnRead.FlatStyle = 'Flat'
$header.Controls.Add($btnRead)

$status = New-Object System.Windows.Forms.Label
$status.Text = '本模块仅做保单层 / 理赔层信息对比；影像资料由独立模块处理。'
$status.Location = New-Object System.Drawing.Point(20, 62)
$status.Size = New-Object System.Drawing.Size(1250, 22)
$status.ForeColor = $muted
$status.Font = New-Object System.Drawing.Font('Microsoft YaHei', 9)
$form.Controls.Add($status)

# ===== 人员核对 =====
$g1 = New-Object System.Windows.Forms.GroupBox
$g1.Text = '人员核对'
$g1.Font = $fontSec
$g1.Location = New-Object System.Drawing.Point(14, 88)
$g1.Size = New-Object System.Drawing.Size(1262, 386)
$form.Controls.Add($g1)

$gridPerson = New-Object System.Windows.Forms.DataGridView
$gridPerson.Location = New-Object System.Drawing.Point(12, 24)
$gridPerson.Size = New-Object System.Drawing.Size(1238, 350)
$gridPerson.AllowUserToAddRows = $false
$gridPerson.RowHeadersVisible = $false
$gridPerson.ReadOnly = $true
$gridPerson.BackgroundColor = 'White'
$gridPerson.AutoSizeColumnsMode = 'Fill'
$gridPerson.SelectionMode = 'CellSelect'
$gridPerson.RowTemplate.Height = 24
$gridPerson.ColumnHeadersHeight = 28
$gridPerson.Font = $fontCell
$gridPerson.Columns.Add('字段', '字段') | Out-Null
$gridPerson.Columns.Add('理赔层', '理赔层') | Out-Null
$gridPerson.Columns.Add('保单层', '保单层') | Out-Null
$gridPerson.Columns[0].FillWeight = 13
$gridPerson.Columns[1].FillWeight = 43
$gridPerson.Columns[2].FillWeight = 44
$g1.Controls.Add($gridPerson)

# ===== 险种 =====
$g2 = New-Object System.Windows.Forms.GroupBox
$g2.Text = '本次理赔涉及的险种'
$g2.Font = $fontSec
$g2.Location = New-Object System.Drawing.Point(14, 486)
$g2.Size = New-Object System.Drawing.Size(1262, 112)
$form.Controls.Add($g2)

$gridRider = New-Object System.Windows.Forms.DataGridView
$gridRider.Location = New-Object System.Drawing.Point(12, 24)
$gridRider.Size = New-Object System.Drawing.Size(1238, 80)
$gridRider.AllowUserToAddRows = $false
$gridRider.RowHeadersVisible = $false
$gridRider.ReadOnly = $true
$gridRider.BackgroundColor = 'White'
$gridRider.AutoSizeColumnsMode = 'Fill'
$gridRider.SelectionMode = 'CellSelect'
$gridRider.RowTemplate.Height = 26
$gridRider.ColumnHeadersHeight = 28
$gridRider.Font = $fontCell
$gridRider.Columns.Add('申请责任', '申请责任') | Out-Null
$gridRider.Columns.Add('险种名称', '险种名称') | Out-Null
$gridRider.Columns.Add('保单号', '保单号') | Out-Null
$gridRider.Columns.Add('保险期间', '保险期间') | Out-Null
$gridRider.Columns[0].FillWeight = 12
$gridRider.Columns[1].FillWeight = 36
$gridRider.Columns[2].FillWeight = 24
$gridRider.Columns[3].FillWeight = 28
$g2.Controls.Add($gridRider)

# ===== 核对意见 =====
$g3 = New-Object System.Windows.Forms.GroupBox
$g3.Text = '核对意见'
$g3.Font = $fontSec
$g3.Location = New-Object System.Drawing.Point(14, 606)
$g3.Size = New-Object System.Drawing.Size(1262, 226)
$form.Controls.Add($g3)

$gridOpinion = New-Object System.Windows.Forms.DataGridView
$gridOpinion.Location = New-Object System.Drawing.Point(12, 24)
$gridOpinion.Size = New-Object System.Drawing.Size(1238, 190)
$gridOpinion.AllowUserToAddRows = $false
$gridOpinion.RowHeadersVisible = $false
$gridOpinion.ReadOnly = $true
$gridOpinion.BackgroundColor = 'White'
$gridOpinion.AutoSizeColumnsMode = 'Fill'
$gridOpinion.SelectionMode = 'CellSelect'
$gridOpinion.RowTemplate.Height = 30
$gridOpinion.ColumnHeadersHeight = 28
$gridOpinion.Font = $fontCell
$gridOpinion.DefaultCellStyle.WrapMode = 'True'
$gridOpinion.AutoSizeRowsMode = 'AllCells'
$gridOpinion.Columns.Add('级别', '级别') | Out-Null
$gridOpinion.Columns.Add('内容', '内容') | Out-Null
$gridOpinion.Columns[0].FillWeight = 10
$gridOpinion.Columns[1].FillWeight = 90
$g3.Controls.Add($gridOpinion)

# ===== 底部按钮 =====
$btnSetup = New-Object System.Windows.Forms.Button
$btnSetup.Text = '模型接口设置'
$btnSetup.Location = New-Object System.Drawing.Point(990, 836)
$btnSetup.Size = New-Object System.Drawing.Size(130, 32)
$btnSetup.Add_Click({ [System.Windows.Forms.MessageBox]::Show('预留：OCR/模型接口配置。', '模型接口设置') })
$form.Controls.Add($btnSetup)

$btnFix = New-Object System.Windows.Forms.Button
$btnFix.Text = '纠正并记录'
$btnFix.Location = New-Object System.Drawing.Point(1130, 836)
$btnFix.Size = New-Object System.Drawing.Size(130, 32)
$btnFix.Add_Click({
    $note = [Microsoft.VisualBasic.Interaction]::InputBox('填写纠正内容（写入本地纠正记录）', '纠正并记录', '')
    if ($note) {
        Add-Content -LiteralPath (Join-Path $Base '纠正记录.txt') -Value ('[{0}] {1}' -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'), $note) -Encoding utf8
        $status.Text = '已记录纠正：' + $note
    }
})
$form.Controls.Add($btnFix)

function Load-Result {
    $rp = Join-Path $script:WorkDir '对比结果.json'
    if (-not (Test-Path -LiteralPath $rp)) { $status.Text = '没有对比结果，先点「读取当前案件」'; return }
    $j = Get-Content -LiteralPath $rp -Raw -Encoding utf8 | ConvertFrom-Json

    $script:CaseNo = if ($j.案件信息.case_no) { $j.案件信息.case_no } else { (Split-Path $script:WorkDir -Leaf) -replace '^案件-', '' }
    $caseText.Text = '案件：' + $script:CaseNo

    # 业务员
    $agent = '未采集'
    $caseAgent = '未采集'
    $supf = Latest $script:WorkDir 'Ego-07-补采2-*.json'
    if ($supf) {
        try {
            $sup = Get-Content -LiteralPath $supf -Raw -Encoding utf8 | ConvertFrom-Json
            if ($sup.agent -and $sup.agent.name) { $agent = $sup.agent.name }
            if ($sup.case_agent) { $caseAgent = [string]$sup.case_agent }
        } catch {}
    }

    # 保单层
    $pol = $null
    $pf = Latest $script:WorkDir 'Ego-07-保单客户信息-*.json'
    if ($pf) { try { $pol = (Get-Content -LiteralPath $pf -Raw -Encoding utf8 | ConvertFrom-Json).被保人 } catch {} }
    $occ = $null
    $of = Latest $script:WorkDir 'Ego-07-保单职业-*.json'
    if ($of) { try { $occ = Get-Content -LiteralPath $of -Raw -Encoding utf8 | ConvertFrom-Json } catch {} }

    $c = $j.客户层信息
    $eventDate = ''
    if ($j.理赔层 -and @($j.理赔层).Count -gt 0) { $eventDate = $j.理赔层[0].accident_date }

    # 保单职业与工作单位匹配
    $matchText = '待核'
    if ($pol) {
        try {
            $code = ($pol.职业 -split '-')[0]
            $mp = Join-Path $Base '职业匹配.py'
            $matchText = (& $Py $mp $pol.年龄 $pol.性别 $code $pol.工作单位 2>&1 | Out-String).Trim()
            if (-not $matchText) { $matchText = '待核' }
        } catch { $matchText = '待核' }
    }

    $pairs = @(
        @('姓名', $c.客户姓名, $(if ($pol) { $pol.姓名 } elseif ($occ) { $occ.被保人.姓名 } else { '' })),
        @('出生日期', $c.出生日期, $(if ($pol) { $pol.出生日期 } else { '' })),
        @('证件号码', $c.证件号码, $(if ($pol) { $pol.证件号码 } else { '' })),
        @('证件有效期起', $c.证件有效起期, $(if ($pol) { $pol.证件有效起期 } else { '' })),
        @('证件有效期止', $c.证件有效止期, $(if ($pol) { $pol.证件有效止期 } else { '' })),
        @('出险日期', $eventDate, ''),
        @('职业', $c.职业, $(if ($pol) { $pol.职业 } elseif ($occ) { $occ.被保人.职业代码 + '-' + $occ.被保人.职业名称 + '（' + $occ.被保人.职业等级 + '）' } else { '' })),
        @('工作单位', '', $(if ($pol) { $pol.工作单位 } elseif ($occ) { $occ.被保人.工作单位 } else { '' })),
        @('手机', $c.联系电话, $(if ($pol) { $pol.手机 } else { '' })),
        @('联系地址', $c.联系地址, $(if ($pol) { $pol.联系地址 } else { '' })),
        @('常住地址', '', $(if ($pol) { $pol.常住地址 } else { '' })),
        @('业务员（协办人）', $caseAgent, $agent),
        @('职业与单位匹配', '', $matchText)
    )
    $gridPerson.Rows.Clear()
    foreach ($r in $pairs) {
        $a = ($r[1] + '').Trim(); $b = ($r[2] + '').Trim()
        if (-not $a) { $a = '未采集' }
        if (-not $b) { $b = '未采集' }
        $idx = $gridPerson.Rows.Add($r[0], $a, $b)
        $both = ($a -ne '未采集' -and $b -ne '未采集')
        function NormVal([string]$v) {
            $t = ($v + '').Trim()
            # 提取职业代码（开头数字串）
            $m = [regex]::Match($t, '^(\d+)')
            $code = if ($m.Success) { $m.Groups[1].Value } else { '' }
            # 提取中文名称：去掉代码、分隔符、等级括号
            $name = $t -replace '^\d+', ''
            $name = $name -replace '^-{1,2}', ''
            $name = $name -replace '（[^）]*）', ''
            $name = $name -replace '\([^)]*\)', ''
            $name = $name -replace '\s', ''
            return ($code + '|' + $name)
        }
        $normA = NormVal $a; $normB = NormVal $b
        $noCompare = ($r[0] -like '业务员*')
        if ($both -and $normA -ne $normB -and -not $noCompare) {
            $row = $gridPerson.Rows[$idx]
            $row.DefaultCellStyle.BackColor = [System.Drawing.Color]::FromArgb(254, 226, 226)
            $row.DefaultCellStyle.ForeColor = [System.Drawing.Color]::FromArgb(153, 27, 27)
            $row.DefaultCellStyle.SelectionBackColor = [System.Drawing.Color]::FromArgb(254, 226, 226)
            $row.DefaultCellStyle.SelectionForeColor = [System.Drawing.Color]::FromArgb(153, 27, 27)
        }
    }

    # 险种：本案保单里的有效险种
    $gridRider.Rows.Clear()
    $policies = @()
    foreach ($f in @((Latest $script:WorkDir 'Ego-07-补采2-*.json'), (Latest $script:WorkDir 'Ego-07-补采-*.json'))) {
        if (-not $f) { continue }
        try { $e = Get-Content -LiteralPath $f -Raw -Encoding utf8 | ConvertFrom-Json } catch { continue }
        if ($e.PSObject.Properties['policies'] -and @($e.policies).Count -gt 0) { $policies = @($e.policies); break }
    }
    $usedPolicy = ''
    $supFile = Latest $script:WorkDir 'Ego-07-补采2-*.json'
    if ($supFile) { try { $supJ = Get-Content -LiteralPath $supFile -Raw -Encoding utf8 | ConvertFrom-Json; if ($supJ.policy_used) { $usedPolicy = [string]$supJ.policy_used } } catch {} }
    $seen = @{}
    foreach ($p in $policies) {
        if ($p.status -ne '有效') { continue }
        # 只保留本案理赔实际使用的保单；没有标记时取医疗类
        if ($usedPolicy) { if ($p.policy_no -ne $usedPolicy) { continue } }
        elseif ($p.rider_name -notmatch '医疗|费用补偿|住院|意外') { continue }
        $key = $p.policy_no + '|' + $p.rider_name
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        $duty = if ($p.rider_name -match '费用补偿|住院') { '医疗（费用补偿）' } elseif ($p.rider_name -match '意外') { '意外医疗' } else { '医疗' }
        $gridRider.Rows.Add($duty, $p.rider_name, $p.policy_no, $p.period) | Out-Null
    }

    # 核对意见：只两部分
    $shown = @($j.规则 | Where-Object { IsAllowed $_.编号 })
    $hits = @($shown | Where-Object { $_.状态 -eq '命中' })
    $pends = @($shown | Where-Object { $_.状态 -eq '待核' })
    $gridOpinion.Rows.Clear()
    $addAlert = {
        param($level, $text)
        $i = $gridOpinion.Rows.Add($level, $text)
        $row = $gridOpinion.Rows[$i]
        $row.DefaultCellStyle.BackColor = $redBg
        $row.DefaultCellStyle.ForeColor = [System.Drawing.Color]::White
        $row.DefaultCellStyle.SelectionBackColor = $redBg
        $row.DefaultCellStyle.SelectionForeColor = [System.Drawing.Color]::White
    }
    $problemLines = @()
    $pcode = ''
    if ($pol) { $pcode = (($pol.职业 -split '-')[0] -replace '\D', '') }
    $ccode = ''
    if ($c.职业) { $ccode = (($c.职业 -split '-')[0] -replace '\D', '') }
    if ($pol -and $pcode -and $ccode -and $pcode -ne $ccode) {
        $problemLines += ('职业不一致：理赔层 ' + $c.职业 + '；保单层 ' + $pol.职业)
    }
    if ($hits.Count -gt 0) { foreach ($h in $hits) { $problemLines += $h.说明 } }
    if ($problemLines.Count -gt 0) { & $addAlert '发现的问题' ($problemLines -join "`r`n") } else { $gridOpinion.Rows.Add('发现的问题', '无') | Out-Null }
    if ($pends.Count -gt 0) { & $addAlert '待人工确认' (($pends | ForEach-Object { $_.说明 }) -join "`r`n") } else { $gridOpinion.Rows.Add('待人工确认', '无') | Out-Null }

    $status.Text = ('已加载 ' + $script:CaseNo + '：通过 ' + @($shown | Where-Object { $_.状态 -eq '通过' }).Count + '，需处理 ' + $hits.Count + '，待核 ' + $pends.Count)
}

$btnRead.Add_Click({
    $btnRead.Enabled = $false
    $status.Text = '正在读取当前打开的初审页面（约 1 分钟）…'
    $form.Refresh()
    try {
        $outF = Join-Path $env:TEMP 'gui-live3.out'; $errF = Join-Path $env:TEMP 'gui-live3.err'
        $liveScript = Join-Path $Base '读取当前案件.ps1'
        $live = Start-Process -FilePath powershell -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $liveScript) -NoNewWindow -Wait -PassThru -RedirectStandardOutput $outF -RedirectStandardError $errF
        $out = Get-Content -LiteralPath $outF -Raw -Encoding utf8 -ErrorAction SilentlyContinue
        $m = [regex]::Match([string]$out, 'CASE=(\S+)')
        $case = if ($m.Success) { $m.Groups[1].Value } else { '' }
        if ($live.ExitCode -ne 0 -or -not $case) {
            $err = Get-Content -LiteralPath $errF -Raw -Encoding utf8 -ErrorAction SilentlyContinue
            throw ('读取失败：' + $out + $err)
        }
        $script:WorkDir = Join-Path $Raw ('案件-' + $case)
        $status.Text = '已读取 ' + $case + '，正在比对…'
        Load-Result
    } catch {
        [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, '读取失败')
    } finally { $btnRead.Enabled = $true }
})

Load-Result
[void]$form.ShowDialog()
