param(
    [string]$Ego = '',
    [string]$Script = 'C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比\采集当前案件.mjs',
    [string]$Ticket = '2140b5dfd12d3a4063f4afed48947fed',
    [string]$SpaceId = ''
)
$ErrorActionPreference = 'Stop'
if (-not $Ego) {
    $egoDir = 'C:\Program Files\Citro Labs\ego lite\Application'
    $latest = (Get-ChildItem -LiteralPath $egoDir -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'ego-browser.exe') } | Sort-Object { try { [version]($_.Name -replace '[^0-9.]','') } catch { [version]'0.0' } } -Descending | Select-Object -First 1)
    if ($latest) { $Ego = Join-Path $latest.FullName 'ego-browser.exe' } else { $Ego = 'ego-browser.exe' }
}
$py = 'C:\Users\qzy\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
$queue = 'C:\Users\qzy\Desktop\智能体平台总工作区\电脑控制权.py'

$check = & $py $queue check $Ticket 2>&1 | Out-String
if ($LASTEXITCODE -ne 0) { Write-Output ('CHECK_FAILED=' + $LASTEXITCODE); exit 1 }

$url = 'file:///' + ($Script -replace '\\', '/')
$spaceFile = 'C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比\_ego_space.txt'
if ($SpaceId) { $env:EGO_SPACE_ID = $SpaceId; Set-Content -Path $spaceFile -Value $SpaceId -Encoding utf8 } else { Remove-Item Env:\EGO_SPACE_ID -ErrorAction SilentlyContinue; Remove-Item $spaceFile -ErrorAction SilentlyContinue }
$out = & $Ego nodejs -e "await import('$url')" 2>&1 | Out-String
$code = $LASTEXITCODE
Write-Output $out.Trim()
Write-Output ('EXIT=' + $code)
exit $code
