# 资料确认（付款确认）一键。
# 用法：.\资料确认-一键.ps1                 只看不点（view）
#       .\资料确认-一键.ps1 -Mode claim    全选+申请，领到工作队列（不付款）
#       .\资料确认-一键.ps1 -Mode pay      付款确认（真付款，用户在场）
#       -Max 件数，默认 1，all = 全部
# 注意：ego 的 nodejs 不继承环境变量，所以模式在 -e 里给 process.env 直接赋值
param([string]$Mode = 'view', [string]$Max = '1')
$js = ((Join-Path $PSScriptRoot '资料确认-付款.mjs') -replace '\\', '/')
ego-browser nodejs -e "process.env.EGO_MODE='$Mode'; process.env.EGO_MAX='$Max'; await import('file:///$js')"
exit $LASTEXITCODE