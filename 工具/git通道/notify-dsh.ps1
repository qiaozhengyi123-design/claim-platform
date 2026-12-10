# notify-dsh.ps1：给 DSH 桌面版指定对话追加一条用户消息（走本地接口，不用 headless、不用刷新，窗口实时可见）
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File notify-dsh.ps1 -SessionId "session-xxx" -Text "做 158 单"
# 实测通过（12-09）：cookie 鉴权 + POST /api/session/prompt -> {"ok":true,"value":{"accepted":true}}
# 注意：别用 Invoke-WebRequest 发 Cookie（会被它自己处理掉导致 401），用 curl.exe 原样发。
param(
    [Parameter(Mandatory=$true)][string]$SessionId,
    [Parameter(Mandatory=$true)][string]$Text
)
$ErrorActionPreference = 'Stop'
function Base64Url([byte[]]$b) { return [Convert]::ToBase64String($b).Replace('+','-').Replace('/','_').TrimEnd('=') }

# 1) 读鉴权 secret（桌面版的 client-connection/browser-session；绝不写进 Git）
$credPath = Join-Path $env:USERPROFILE '.dsh\.credentials.yaml'
$cred = Get-Content $credPath -Raw -Encoding UTF8
$m = [regex]::Match($cred, 'client-connection/browser-session:[\s\S]*?secret:\s*([A-Za-z0-9_\-]+)')
if (-not $m.Success) { Write-Output 'RESULT=error(no secret)'; exit 1 }
$secretB64 = $m.Groups[1].Value
$pad = '=' * ((4 - $secretB64.Length % 4) % 4)
$secret = [Convert]::FromBase64String($secretB64.Replace('-','+').Replace('_','/') + $pad)

# 2) 找 DSH 桌面版当前监听的 127.0.0.1 端口（端口重启会变，别写死）
$dshPids = @((Get-Process 'DeepSeek Harness' -ErrorAction SilentlyContinue).Id)
if (-not $dshPids) { Write-Output 'RESULT=error(DSH 桌面版没开)'; exit 1 }
$port = (Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -ErrorAction SilentlyContinue | Where-Object { $dshPids -contains $_.OwningProcess } | Select-Object -First 1 -ExpandProperty LocalPort)
if (-not $port) { Write-Output 'RESULT=error(找不到 DSH 监听端口)'; exit 1 }
$authority = "127.0.0.1:$port"
$sha = [System.Security.Cryptography.SHA256]::Create()
$cookieName = 'dsh-auth-' + (Base64Url $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($authority)))
$now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$issuedAt = $now - 1000
$expiresAt = $now + 86400000   # 1 天，远小于 30 天上限（expiresAt-issuedAt 超上限会 401）
$pl = @{ version = 1; authority = $authority; issuedAt = $issuedAt; expiresAt = $expiresAt } | ConvertTo-Json -Compress
$body = Base64Url ([Text.Encoding]::UTF8.GetBytes($pl))
$hmac = New-Object System.Security.Cryptography.HMACSHA256
$hmac.Key = $secret
$sig = Base64Url ($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($body)))
$cookie = "$cookieName=v1.$body.$sig"

# 3) POST /api/session/prompt（typert RPC 信封），body 写临时文件再 --data-binary，避免引号/编码被改
$requestId = 'notify-' + ([guid]::NewGuid().ToString('N').Substring(0, 12))
$inner = @{ requestId = $requestId; sessionId = $SessionId; mode = 'queue'; content = @(@{ type = 'text'; text = $Text }) }
$envelope = @{ type = 'client-request'; rpcId = $requestId; method = 'session/prompt'; payload = @{ args = @{ request = $inner } } } | ConvertTo-Json -Depth 10 -Compress
$tmp = Join-Path $env:TEMP ('notify-' + $requestId + '.json')
[System.IO.File]::WriteAllText($tmp, $envelope, (New-Object System.Text.UTF8Encoding($false)))

$out = & curl.exe -s -X POST ("http://" + $authority + "/api/session/prompt") -H "Cookie: $cookie" -H 'Content-Type: application/json; charset=utf-8' --data-binary "@$tmp" 2>&1
Remove-Item $tmp -Force -ErrorAction SilentlyContinue
$code = $LASTEXITCODE
if ($out -match '"accepted"\s*:\s*true') { Write-Output 'RESULT=ok ' + $out }
else { Write-Output ('RESULT=fail(exit=' + $code + ') ' + $out) }
