$ErrorActionPreference = 'Stop'
$base = Split-Path $PSScriptRoot -Parent
$results = New-Object System.Collections.Generic.List[object]

function Add-Result([string]$name, [bool]$ok, [string]$detail) {
    $results.Add([pscustomobject]@{ 检查 = $name; 结果 = $(if ($ok) { '通过' } else { '失败' }); 说明 = $detail })
}

try {
    $health = Invoke-RestMethod 'http://127.0.0.1:8772/api/health' -TimeoutSec 5
    Add-Result '本地服务' ([bool]$health.ok) "port=$($health.port)"
} catch {
    Add-Result '本地服务' $false $_.Exception.Message
}

try {
    $boot = Invoke-RestMethod 'http://127.0.0.1:8772/api/bootstrap' -TimeoutSec 5
    $modelOk = $boot.settings.textModel -eq 'deepseek-flash' -and $boot.settings.imageModel -eq 'deepseek-flash'
    Add-Result '模型设置' ($modelOk -and $boot.settings.enabled) "text=$($boot.settings.textModel) image=$($boot.settings.imageModel) enabled=$($boot.settings.enabled)"
    Add-Result '模块数据' ($boot.modules.Count -ge 1) "modules=$($boot.modules.Count)"
} catch {
    Add-Result '模型/模块' $false $_.Exception.Message
}

$exe = Join-Path $base '程序\自动理赔平台.exe'
$node = Join-Path $base '程序\node.exe'
$python = Join-Path $base '程序\python\Scripts\python.exe'
$ocrScript = Join-Path $base '源码\本地识别.py'
$desktopScript = Join-Path $base '源码\桌面工具.py'
$webviewLoader = Join-Path $base '程序\WebView2Loader.dll'
$rules = Join-Path $base '数据\agent行为准则.md'
$profile = Join-Path $base '数据\浏览器配置'

Add-Result '原生启动器' (Test-Path $exe) $exe
Add-Result '内置 Node' (Test-Path $node) $node
Add-Result '内置 Python' (Test-Path $python) $python
Add-Result 'OCR 脚本' (Test-Path $ocrScript) $ocrScript
Add-Result '桌面脚本' (Test-Path $desktopScript) $desktopScript
Add-Result 'WebView2Loader' (Test-Path $webviewLoader) $webviewLoader
Add-Result '行为准则' (Test-Path $rules) $rules
Add-Result '浏览器配置目录' (Test-Path $profile) $profile

if (Test-Path $python) {
    try {
        & $python -c "import rapidocr, pyautogui, pyperclip; print('ok')" 2>$null | Out-Null
        Add-Result '本地 Python 依赖' ($LASTEXITCODE -eq 0) 'rapidocr + pyautogui + pyperclip'
    } catch {
        Add-Result '本地 Python 依赖' $false $_.Exception.Message
    }
}

$app = Get-Process -Name '自动理赔平台' -ErrorAction SilentlyContinue
Add-Result '原生窗口进程' ([bool]$app) $(if ($app) { "pid=$($app.Id)" } else { '未运行' })

$report = Join-Path $base '数据\验收报告.txt'
$results | Format-Table -AutoSize | Out-String | Set-Content $report -Encoding UTF8
$results | Format-Table -AutoSize
$failed = @($results | Where-Object { $_.结果 -eq '失败' }).Count
Write-Output "验收结果：$($results.Count - $failed)/$($results.Count) 通过；报告：$report"
if ($failed -gt 0) { exit 1 }

