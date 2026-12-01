# 资料确认（付款确认）一键。-Mode 看/领/付；-Max 件数（默认 1，all = 全部）
# 第一次：.\资料确认-一键.ps1            只看不点，回传页面结构
# 第二次：.\资料确认-一键.ps1 -Mode 付    只付 1 件，人在旁边看
# 以后：  .\资料确认-一键.ps1 -Mode 付 -Max all
param([string]$Mode = '看', [string]$Max = '1')
$env:EGO_MODE = $Mode; $env:EGO_MAX = $Max
$js = (Join-Path $PSScriptRoot '资料确认-付款.mjs') -replace '\\', '/'
ego-browser nodejs -e "await import('file:///$js')"
exit $LASTEXITCODE
