# 用飞书机器人给同事发一条消息
# 用法：.\发消息给同事.ps1 -To 车四通 -Text "内容"
#      或者双击 发消息给同事.bat，按提示输入
param(
    [string]$To,
    [string]$Text
)
$ErrorActionPreference = 'Stop'
$exe = 'C:\Users\qzy\AppData\Local\Programs\nodejs\node_modules\@larksuite\cli\bin\lark-cli.exe'
if (-not $To) { $To = Read-Host '发给谁（姓名）' }
if (-not $Text) { $Text = Read-Host '发什么内容' }
if (-not $To -or -not $Text) { Write-Host '姓名和内容都要填'; exit 1 }

Write-Host "正在查 $To 的飞书账号…"
$r = & $exe contact +search-user --query $To --as user 2>&1 | Out-String
try { $j = $r | ConvertFrom-Json } catch { Write-Host "查询失败：$($r.Substring(0,[Math]::Min(200,$r.Length)))"; exit 1 }
$u = $j.data.users | Where-Object { $_.localized_name -eq $To } | Select-Object -First 1
if (-not $u) { $u = $j.data.users | Select-Object -First 1 }
if (-not $u) { Write-Host "找不到 $To"; exit 1 }
$openId = $u.open_id
Write-Host "找到：$($u.localized_name)（$openId）"

$content = @{ text = $Text } | ConvertTo-Json -Compress
$body = @{ receive_id = $openId; msg_type = 'text'; content = $content } | ConvertTo-Json -Compress
$out = $body | & $exe api POST /open-apis/im/v1/messages '--params={"receive_id_type":"open_id"}' --data - --as bot 2>&1 | Out-String
if ($out -match '"ok"\s*:\s*true') {
    Write-Host "已发送给 $($u.localized_name)" -ForegroundColor Green
} else {
    Write-Host "发送失败：" -ForegroundColor Red
    Write-Host $out.Substring(0,[Math]::Min(500,$out.Length))
    if ($out -match '230013') { Write-Host '（230013 = 对方不在飞书应用「可用范围」里）' }
}
