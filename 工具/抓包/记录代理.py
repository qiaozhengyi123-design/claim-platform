"""记录代理.py（202）—— 只为看清 EasyScan 往内网上传影像时发的是什么请求。

在本机开一个 HTTP 代理（默认 127.0.0.1:8080），把 EasyScan 的代理设置指过来：
每条连接照常转发到目标服务器（不改任何内容），同时把「客户端 → 服务器」方向的原始字节
存到 输出目录\\<序号>-<主机>.bin，并在 输出目录\\记录.txt 记一行：时间、方法、地址、头字段名、请求体大小。
HTTPS（CONNECT）只记主机名，原样打隧道，看不到内容。

用法：python 记录代理.py [--port 8080] [--out <目录>] [--upstream 127.0.0.1:7900] [--only minshenglife]
  --upstream：原来系统代理是什么就填什么（218：公司电脑原本走 127.0.0.1:7900），不是 --only 里的主机都转给它，不影响上网
  --only：只记、只直连这些主机（逗号分隔的关键字），其余原样转给 upstream
输出目录默认 保单层与理赔层信息对比\\私有\\抓包（不进仓库）。Ctrl+C 停。
记录里有账号/cookie/客户资料，只在本机看，别提交、别贴进反馈。
"""
import argparse
import datetime
import os
import socket
import threading

DEFAULT_OUT = r"C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比\私有\抓包"
lock = threading.Lock()
counter = [0]


def pipe(src, dst, sink=None):
    try:
        while True:
            data = src.recv(65536)
            if not data:
                break
            if sink:
                sink.write(data)
            dst.sendall(data)
    except OSError:
        pass
    finally:
        for s in (src, dst):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


UPSTREAM = None   # (host, port)
ONLY = []


def mine(host):
    return not ONLY or any(k in host for k in ONLY)


def handle(client, out):
    head = b""
    while b"\r\n\r\n" not in head and len(head) < 65536:
        chunk = client.recv(4096)
        if not chunk:
            client.close()
            return
        head += chunk
    line, _, rest = head.partition(b"\r\n")
    parts = line.decode("latin1").split(" ")
    if len(parts) < 2:
        client.close()
        return
    method, target = parts[0], parts[1]
    headers = rest.split(b"\r\n\r\n")[0].decode("latin1").split("\r\n")
    names = [h.split(":", 1)[0] for h in headers if ":" in h]
    length = next((h.split(":", 1)[1].strip() for h in headers if h.lower().startswith("content-length:")), "")
    with lock:
        counter[0] += 1
        n = counter[0]
    now = datetime.datetime.now().strftime("%H:%M:%S")
    if method == "CONNECT" and UPSTREAM and not mine(target):
        try:   # 218：别的网站的 HTTPS 原样交给原来的代理，自己不碰
            server = socket.create_connection(UPSTREAM, timeout=30)
            server.sendall(head)
        except OSError:
            client.close()
            return
        threading.Thread(target=pipe, args=(server, client), daemon=True).start()
        pipe(client, server)
        return
    if method != "CONNECT" and UPSTREAM and not mine(target):
        try:
            server = socket.create_connection(UPSTREAM, timeout=30)
            server.sendall(head)
        except OSError:
            client.close()
            return
        threading.Thread(target=pipe, args=(server, client), daemon=True).start()
        pipe(client, server)
        return
    if method == "CONNECT":
        host, _, port = target.partition(":")
        with open(os.path.join(out, "记录.txt"), "a", encoding="utf-8") as f:
            f.write("%s #%d CONNECT %s（HTTPS 隧道，看不到内容）\n" % (now, n, target))
        try:
            server = socket.create_connection((host, int(port or 443)), timeout=30)
        except OSError as exc:
            client.sendall(b"HTTP/1.1 502 Bad Gateway\r\n\r\n")
            client.close()
            return
        client.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        threading.Thread(target=pipe, args=(server, client), daemon=True).start()
        pipe(client, server)
        return
    # 普通 HTTP：目标写在请求行里（http://host:port/path）
    hostport = target.split("://", 1)[-1].split("/", 1)[0]
    host, _, port = hostport.partition(":")
    path = "/" + target.split("://", 1)[-1].split("/", 1)[1] if "/" in target.split("://", 1)[-1] else "/"
    with open(os.path.join(out, "记录.txt"), "a", encoding="utf-8") as f:
        f.write("%s #%d %s %s%s 头字段=%s 请求体=%s 字节\n" % (now, n, method, hostport, path.split("?")[0], ",".join(names), length or "?"))
    try:
        server = socket.create_connection((host, int(port or 80)), timeout=60)
    except OSError:
        client.sendall(b"HTTP/1.1 502 Bad Gateway\r\n\r\n")
        client.close()
        return
    sink = open(os.path.join(out, "%04d-%s.bin" % (n, host.replace(":", "_"))), "wb")
    # 请求行改成相对路径再发给服务器（代理规矩）
    fixed = head.replace(line, ("%s %s %s" % (method, path, parts[2] if len(parts) > 2 else "HTTP/1.1")).encode("latin1"), 1)
    sink.write(fixed)
    server.sendall(fixed)
    threading.Thread(target=pipe, args=(server, client), daemon=True).start()
    pipe(client, server, sink)
    sink.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--upstream", default="")
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    global UPSTREAM, ONLY
    if a.upstream:
        h, _, pt = a.upstream.partition(":")
        UPSTREAM = (h, int(pt or 80))
    ONLY = [k for k in a.only.split(",") if k]
    os.makedirs(a.out, exist_ok=True)
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", a.port))
    srv.listen(50)
    print("记录代理在 127.0.0.1:%d，记录写到 %s" % (a.port, a.out), flush=True)
    while True:
        c, _ = srv.accept()
        threading.Thread(target=handle, args=(c, a.out), daemon=True).start()


if __name__ == "__main__":
    main()
