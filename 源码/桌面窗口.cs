using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class Program
{
    const int Port = 8772;
    const string Url = "http://127.0.0.1:8772/";

    [STAThread]
    static void Main()
    {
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

    static void EnsureServer(string baseDir)
    {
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

        for (int i = 0; i < 60; i++)
        {
            if (IsUp()) return;
            Thread.Sleep(250);
        }
        throw new Exception("本地服务没有启动，请查看 数据\\启动日志.txt");
    }

    static void AppendLog(string path, string line)
    {
        if (line == null) return;
        try { File.AppendAllText(path, line + "\n", Encoding.UTF8); } catch { }
    }
}
