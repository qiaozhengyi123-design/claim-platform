$ErrorActionPreference = 'Continue'
$base = Split-Path $PSScriptRoot -Parent
$node = Join-Path $base '程序\node.exe'
$python = Join-Path $base '程序\python\Scripts\python.exe'
$results = New-Object System.Collections.Generic.List[object]
$report = Join-Path $base '数据\开发验收报告.txt'

function Add-Result([string]$name, [bool]$ok, [string]$detail) {
    $results.Add([pscustomobject]@{ 检查 = $name; 结果 = $(if ($ok) { '通过' } else { '失败' }); 说明 = $detail })
}

Push-Location $base
try {
    try {
        $health = Invoke-RestMethod 'http://127.0.0.1:8772/api/health' -TimeoutSec 5
        Add-Result '服务健康' ([bool]$health.ok) "port=$($health.port)"
    } catch {
        Add-Result '服务健康' $false $_.Exception.Message
    }

    Add-Result 'Node' (Test-Path $node) $node
    Add-Result 'Python' (Test-Path $python) $python

    if (Test-Path $node) {
        & $node --check server.js 2>$null | Out-Null
        Add-Result 'server.js 语法' ($LASTEXITCODE -eq 0) "exit=$LASTEXITCODE"
        & $node --check '页面/app.js' 2>$null | Out-Null
        Add-Result 'app.js 语法' ($LASTEXITCODE -eq 0) "exit=$LASTEXITCODE"

        $tsVersion = (& $node -e "console.log(require('typescript').version)" 2>$null | Select-Object -Last 1)
        Add-Result 'TypeScript' ([bool]($tsVersion -like '5.9*')) "version=$tsVersion"
        $gitExe = Join-Path $base '程序\PortableGit\bin\git.exe'
        if (Test-Path $gitExe) {
            $gitChanges = @(& $gitExe -C $base status --porcelain 2>$null)
            Add-Result 'Git 工作区' ($gitChanges.Count -eq 0) "changed=$($gitChanges.Count)"
        } else {
            Add-Result 'Git 工作区' $false 'PortableGit missing'
        }
    }

    if (Test-Path $python) {
        & $python -m compileall -q '源码' 2>$null | Out-Null
        Add-Result 'Python 编译' ($LASTEXITCODE -eq 0) "exit=$LASTEXITCODE"
    }

    Add-Result 'CI 配置' (Test-Path '.github\workflows\check.yml') '.github\workflows\check.yml'
    Add-Result '原生 Git' (Test-Path '程序\PortableGit\bin\git.exe') '程序\PortableGit\bin\git.exe'
    Add-Result '技能目录' (Test-Path '数据\技能') '数据\技能'
    Add-Result '平台启动器' (Test-Path '程序\自动理赔平台.exe') '程序\自动理赔平台.exe'
    $app = Get-Process -Name '自动理赔平台' -ErrorAction SilentlyContinue
    Add-Result '原生窗口' ([bool]$app) $(if ($app) { "pid=$($app.Id)" } else { '未运行' })
} finally {
    Pop-Location
}

$results | Format-Table -AutoSize | Out-String | Set-Content $report -Encoding UTF8
$results | Format-Table -AutoSize
$failed = @($results | Where-Object { $_.结果 -eq '失败' }).Count
Write-Output "开发验收：$($results.Count - $failed)/$($results.Count) 通过；报告：$report"
if ($failed -gt 0) { exit 1 }



