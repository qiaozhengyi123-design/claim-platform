param(
    [string]$InputFile,
    [string]$ExtraFile,
    [string]$ImageFile,
    [string]$OcrFile,
    [string]$MaterialFile,
    [string]$ExpenseFile,
    [string]$InvoiceFile,
    [string]$PolicyOccFile,
    [string]$OutDir
)
$ErrorActionPreference = 'Stop'
$Base = 'C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比'
$Py = 'C:\Users\qzy\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
$Alert = 'C:\Users\qzy\Desktop\智能体平台总工作区\管理调度\任务栏提醒.ps1'
$Log = Join-Path $Base '班次运行日志.txt'

if (-not $InputFile) {
    $InputFile = (Get-ChildItem -LiteralPath (Join-Path $Base '原始') -Filter 'Ego-07-真实-含第2页-*.json' -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
    if (-not $InputFile) {
        $InputFile = (Get-ChildItem -LiteralPath (Join-Path $Base '原始') -Filter 'Ego-07-真实-*.json' -File |
            Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
    }
}
if (-not $ExtraFile) {
    $ExtraFile = (Get-ChildItem -LiteralPath (Join-Path $Base '原始') -Filter 'Ego-07-补采2-*.json' -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $ImageFile) {
    $ImageFile = (Get-ChildItem -LiteralPath (Join-Path $Base '原始') -Filter 'Ego-07-影像-*.json' -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $OcrFile) {
    $OcrFile = (Get-ChildItem -LiteralPath (Join-Path $Base '原始') -Filter '影像OCR字段-*.json' -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $MaterialFile) {
    $MaterialFile = (Get-ChildItem -LiteralPath (Join-Path $Base '原始') -Filter '影像材料识别-*.json' -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $ExpenseFile) {
    $ExpenseFile = (Get-ChildItem -LiteralPath (Join-Path $Base '原始') -Filter 'Ego-07-补充证据-*.json' -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $InvoiceFile) {
    $InvoiceFile = (Get-ChildItem -LiteralPath (Join-Path $Base '原始') -Filter '费用发票明细-*.json' -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $PolicyOccFile) {
    $PolicyOccFile = (Get-ChildItem -LiteralPath (Join-Path $Base '原始') -Filter 'Ego-07-保单职业-*.json' -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $OutDir) { $OutDir = $Base }

Push-Location $Base
try {
    $args = @('对比台-CLI.py', '--input', $InputFile, '--out', $OutDir)
    if ($ExtraFile) { $args += @('--extra', $ExtraFile) }
    if ($ImageFile) { $args += @('--images', $ImageFile) }
    if ($OcrFile) { $args += @('--ocr', $OcrFile) }
    if ($MaterialFile) { $args += @('--material', $MaterialFile) }
    if ($ExpenseFile) { $args += @('--expense', $ExpenseFile) }
    if ($InvoiceFile) { $args += @('--invoices', $InvoiceFile) }
    if ($PolicyOccFile) { $args += @('--policy-occ', $PolicyOccFile) }
    $out = & $Py @args 2>&1 | Out-String
    $code = $LASTEXITCODE
} finally { Pop-Location }

$resultPath = Join-Path $OutDir '对比结果.json'
if ($code -eq 0 -and (Test-Path -LiteralPath $resultPath)) {
    $r = Get-Content -LiteralPath $resultPath -Raw -Encoding utf8 | ConvertFrom-Json
    $s = $r.统计
    $line = ('[{0}] 规则 {1}：命中 {2}、通过 {3}、待核 {4}、缺项 {5}' -f (Get-Date).ToString('HH:mm:ss'), $s.规则总数, $s.命中, $s.通过, $s.待核, $s.缺项)
    $msg = ('OK 命中{0}/通过{1}/待核{2}' -f $s.命中, $s.通过, $s.待核)
} else {
    $line = ('[{0}] 跑批失败 exit={1}' -f (Get-Date).ToString('HH:mm:ss'), $code)
    $msg = 'FAIL'
}
$line | Add-Content -LiteralPath $Log -Encoding utf8
Write-Output $line
if (Test-Path -LiteralPath $Alert) {
    Start-Process -FilePath powershell -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', $Alert,
        '-Title', '对比跑批完成', '-Message', $msg, '-Seconds', '0') -WindowStyle Hidden
}
