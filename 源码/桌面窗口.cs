using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class Program
{
    const int Port = 8772;
    const string Url = "http://127.0.0.1:8772/";

    [DllImport("user32.dll")] static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);

    [STAThread]
    static void Main()
    {
        // 048：已经开着一个窗口就把它调到前面，不再开第二个（以前双击没反应多半是窗口藏在后面/最小化）
        bool fresh;
        var mutex = new Mutex(true, "ClaimsStudioDesktopWindow", out fresh);
        if (!fresh)
        {
            IntPtr h = FindWindow(null, "自动理赔搭建平台");
            if (h != IntPtr.Zero) { ShowWindow(h, 9); SetForegroundWindow(h); }
            return;
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        string baseDir = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".."));
        try
        {
            EnsureServer(baseDir);
        }
        catch (Exception ex)
        {
            MessageBox.Show("本地服务没有启动：\n" + ex.Message, "自动理赔搭建平台", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        var form = new Form();
        form.Text = "自动理赔搭建平台";
        form.Width = 1440;
        form.Height = 900;
        form.MinimumSize = new Size(1080, 680);
        form.StartPosition = FormStartPosition.CenterScreen;

        var web = new WebView2();
        web.Dock = DockStyle.Fill;
        form.Controls.Add(web);

        string userData = Path.Combine(baseDir, "数据", "WebView2");
        Directory.CreateDirectory(userData);

        form.Load += async (sender, args) =>
        {
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null, userData, null);
                await web.EnsureCoreWebView2Async(env);
                web.CoreWebView2.Navigate(Url);
            }
            catch (Exception ex)
            {
                MessageBox.Show("WebView2 启动失败：\n" + ex.Message, "自动理赔搭建平台", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                try { Process.Start(Url); } catch { }
            }
        };

        bool restarting = false;
        var watchdog = new System.Windows.Forms.Timer { Interval = 5000 };
        watchdog.Tick += async (sender, args) =>
        {
            if (IsUp() || restarting) return;
            restarting = true;
            try
            {
                await System.Threading.Tasks.Task.Run(() => EnsureServer(baseDir));
                if (web.CoreWebView2 != null) web.Reload();
            }
            catch { }
            finally { restarting = false; }
        };
        watchdog.Start();

        Application.Run(form);
        watchdog.Stop();
        watchdog.Dispose();
        GC.KeepAlive(mutex);
    }

    static bool IsUp()
    {
        try
        {
            using (var client = new TcpClient())
            {
                var task = client.ConnectAsync("127.0.0.1", Port);
                return task.Wait(500) && client.Connected;
            }
        }
        catch
        {
            return false;
        }
    }

    static string FindNode()
    {
        string[] candidates = new string[]
        {
            Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "node.exe"),
            @"C:\Users\qzy\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe",
            @"C:\Program Files\nodejs\node.exe",
            @"C:\Program Files (x86)\nodejs\node.exe",
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe")
        };
        foreach (string candidate in candidates)
        {
            if (File.Exists(candidate)) return candidate;
        }
        string path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string folder in path.Split(';'))
        {
            try
            {
                string candidate = Path.Combine(folder.Trim(), "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            catch { }
        }
        return null;
    }

    // 048：后台服务比 server.js 旧（打过补丁没重启）就先关掉旧的再起新的；服务卡死（端口开着但不应答）也重起
    static void RestartIfStale(string baseDir)
    {
        if (!IsUp()) return;
        string server = Path.Combine(baseDir, "server.js");
        int pid = 0; long started = 0;
        try
        {
            using (var wc = new WebClient())
            {
                wc.Encoding = Encoding.UTF8;
                string json = wc.DownloadString(Url + "api/health");
                Match m1 = Regex.Match(json, "\"pid\":(\\d+)");
                Match m2 = Regex.Match(json, "\"startedAt\":(\\d+)");
                if (m1.Success) pid = int.Parse(m1.Groups[1].Value);
                if (m2.Success) started = long.Parse(m2.Groups[1].Value);
            }
        }
        catch { }
        if (pid == 0 || started == 0) { KillPort(); return; }   // 老版本没有 pid 或者不应答：按端口关
        long mtime = (long)(File.GetLastWriteTimeUtc(server) - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        if (mtime <= started) return;    // 服务已经是最新代码
        try { Process.GetProcessById(pid).Kill(); } catch { }
        WaitDown();
    }

    static void KillPort()
    {
        try
        {
            var info = new ProcessStartInfo("cmd.exe", "/c for /f \"tokens=5\" %a in ('netstat -ano ^| findstr LISTENING ^| findstr :" + Port + "') do taskkill /F /PID %a");
            info.CreateNoWindow = true; info.UseShellExecute = false;
            Process.Start(info).WaitForExit(8000);
        }
        catch { }
        WaitDown();
    }

    static void WaitDown()
    {
        for (int i = 0; i < 40 && IsUp(); i++) Thread.Sleep(250);
    }

    static string LogTail(string log)
    {
        try
        {
            string[] lines = File.ReadAllLines(log, Encoding.UTF8);
            int from = Math.Max(0, lines.Length - 6);
            return string.Join("\n", lines, from, lines.Length - from);
        }
        catch { return ""; }
    }

    static void EnsureServer(string baseDir)
    {
        RestartIfStale(baseDir);
        if (IsUp()) return;

        string node = FindNode();
        if (node == null) throw new Exception("没有找到 Node.js。");
        string server = Path.Combine(baseDir, "server.js");
        if (!File.Exists(server)) throw new Exception("没有找到 server.js：" + server);

        var info = new ProcessStartInfo(node, "\"" + server + "\"");
        info.WorkingDirectory = baseDir;
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;

        string dataDir = Path.Combine(baseDir, "数据");
        Directory.CreateDirectory(dataDir);
        string log = Path.Combine(dataDir, "启动日志.txt");

        var process = new Process();
        process.StartInfo = info;
        process.OutputDataReceived += (sender, args) => AppendLog(log, args.Data);
        process.ErrorDataReceived += (sender, args) => AppendLog(log, args.Data);
        process.Start();
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();

        // 048：等待从 15 秒放宽到 60 秒（电脑忙、杀毒扫描时 Node 起得慢）；失败时把日志最后几行直接显示出来
        for (int i = 0; i < 240; i++)
        {
            if (IsUp()) return;
            if (process.HasExited) break;
            Thread.Sleep(250);
        }
        throw new Exception("本地服务没有启动。启动日志最后几行：\n" + LogTail(log));
    }

    static void AppendLog(string path, string line)
    {
        if (line == null) return;
        try { File.AppendAllText(path, line + "\n", Encoding.UTF8); } catch { }
    }
}
