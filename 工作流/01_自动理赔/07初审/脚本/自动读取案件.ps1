# 自动读取案件（统一入口）
# 保留原调用方式：-CaseNo <立案号>；内部改为调用 07初审-一键.ps1，
# 保证每次都用同一套输入（真实/补采2/保单职业/影像/OCR/材料/费用/发票）并出台账口径一致的结果。
# -Ticket 仅为兼容旧调用保留，票据统一由 一键 自己取/还。
param(
    [Parameter(Mandatory = $true)][string]$CaseNo,
    [string]$Ticket = ''
)
$ErrorActionPreference = 'Continue'
$Base = 'C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比'
$One = Join-Path $Base '07初审-一键.ps1'
$Dir = Join-Path $Base ('原始\案件-' + $CaseNo)

$out = & powershell -NoProfile -ExecutionPolicy Bypass -File $One -CaseNo $CaseNo 2>&1 | Out-String
Write-Output $out.Trim()

$result = Join-Path $Dir '对比结果.json'
if (Test-Path -LiteralPath $result) {
    Write-Output ('CASE=' + $CaseNo)
    Write-Output ('DIR=' + $Dir)
    exit 0
}
Write-Output ('COLLECT_FAILED=' + $CaseNo)
exit 3
