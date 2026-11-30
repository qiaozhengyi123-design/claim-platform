---
name: diagnose-intranet-access
description: 内网站点在浏览器里打不开（ERR_CONNECTION_CLOSED、ERR_TIMED_OUT、ERR_PROXY_CONNECTION_FAILED、502），但命令行 curl 能通；或者本地代理分流异常（该直连的内网被塞进代理、该走代理的外网被直连）时使用。提供「命令行 vs 浏览器」「域名 vs IP」「代理例外名单」三组证据的定位顺序、注册表修复方法与内外网双通道验证。
metadata:
  version: "1.0"
  date: "2026-11-30"
---

# 内网与代理分流排查

## 何时用
- 浏览器打不开内网站点，但 `curl`、ping、端口探测都正常。
- 开了科学上网代理后内网进不去；关掉代理外网又上不去。
- 报 `ERR_CONNECTION_CLOSED`、`ERR_TIMED_OUT`、`ERR_PROXY_CONNECTION_FAILED`、`502`。

先记住一句：**这类问题九成不是「网络不通」，是「分流走错了」。** 报错文案几乎总是误导成「服务器挂了」。

## 第 0 步：同一 URL 拿三组证据

```powershell
# 1) 直连，无视系统代理
curl.exe -s -o NUL -w "direct=%{http_code} t=%{time_total}s`n" --max-time 10 https://内网域名/

# 2) 显式走本地代理（端口从系统代理设置读，别猜）
curl.exe -s -o NUL -w "proxy=%{http_code}`n" --max-time 10 -x http://127.0.0.1:7900 https://内网域名/

# 3) 浏览器（无头，不弹窗）
& "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" --headless=new --disable-gpu --no-first-run --user-data-dir="$env:TEMP\probe_$(Get-Random)" --virtual-time-budget=9000 --dump-dom https://内网域名/ 2>$null | Select-String '页面关键词'
```

判读：

| 直连 | 走代理 | 浏览器 | 结论 |
|---|---|---|---|
| 200 | 502 / 超时 | 失败 | **分流问题** → 第 2 步 |
| 200 | 200 | 成功 | 没问题，别改 |
| 失败 | 失败 | 失败 | 真网络 / DNS 问题 → 第 4 步 |

## 第 1 步：域名 vs IP，再缩一圈

```powershell
Resolve-DnsName 内网域名 | Where-Object IPAddress
Test-NetConnection 内网域名 -Port 443 | Select-Object TcpTestSucceeded
```

浏览器访问 `https://内网IP/`：
- 报**证书名不匹配**（`ERR_CERT_COMMON_NAME_INVALID`）= TCP/TLS 已握手，**服务器可达**，问题只在「怎么走到它」。
- 报**连接被关闭** = 连都没连上。

## 第 2 步：查系统代理例外名单（关键）

```powershell
$k = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
Get-ItemProperty $k | Select-Object ProxyEnable, ProxyServer, ProxyOverride, AutoConfigURL
```

**坑在这里**：名单里的 `10.*`、`172.16.*`、`192.168.*` 是 **IP 段**，只匹配 IP 字面量；而浏览器拿去比对的是 **域名**。`core.example.com` 跟 `10.*` 永远对不上 → 被塞进代理 → 代理在公网 → 进不了内网。`<local>` 也只匹配「不带点的主机名」。

## 第 3 步：修复（加域名例外）

```powershell
$k = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$old = (Get-ItemProperty $k).ProxyOverride   # 先备份原值再改
$new = $old.TrimEnd(';') + ';*.example.com'
Set-ItemProperty $k -Name ProxyOverride -Value $new -Type String

Add-Type 'using System;using System.Runtime.InteropServices;public class W{[DllImport("wininet.dll")]public static extern bool InternetSetOption(IntPtr h,int o,IntPtr b,int l);}'
[W]::InternetSetOption([IntPtr]::Zero,39,[IntPtr]::Zero,0) | Out-Null   # SETTINGS_CHANGED
[W]::InternetSetOption([IntPtr]::Zero,37,[IntPtr]::Zero,0) | Out-Null   # REFRESH
```

通配符规则：`*.example.com` 匹配所有子域；`example.com` 只匹配它自己。

## 第 4 步：验证（内网、外网各一次）

用第 0 步的 headless 命令分别打开内网站点与 `https://www.google.com/`，两边都出内容才算通关。

## 已知的坑
1. **代理软件会重写** `ProxyOverride`（启动、切节点时）。彻底办法是在代理软件里加直连规则，如 Clash：`DOMAIN-SUFFIX,example.com,DIRECT`；它自带的 bypass 输入框也可能只认 IP。
2. **TUN 模式**（虚拟网卡全局接管）会绕过例外名单，只能靠代理软件规则分流。
3. **Firefox 自己管代理**，默认不读系统设置，要手动选「使用系统代理设置」。
4. 例外名单在 `HKCU`，**按 Windows 用户**生效，换账户不带过去。
5. 系统代理端口不一定是 7890/7897 —— 本例是 **7900**，从注册表读，别猜。
6. 浏览器可能缓存失败状态：先刷新；顽固就用全新 `--user-data-dir` 再验。

## 案例（2026-11-30）
`core.minshenglife.com` → 内网 `10.4.128.21`。浏览器 `ERR_CONNECTION_CLOSED`；curl 直连 200；显式走代理 502；访问 IP 报证书名不匹配（证明可达）。例外名单里只有 `10.*`。加 `*.minshenglife.com` 后立即恢复，Chrome / Edge / 360 同时生效（都读系统代理）。