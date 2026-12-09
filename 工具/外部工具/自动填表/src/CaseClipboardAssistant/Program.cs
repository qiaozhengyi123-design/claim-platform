using System;
using System.Threading;
using System.Windows.Forms;

namespace CaseClipboardAssistant
{
	// Token: 0x02000004 RID: 4
	internal static class Program
	{
		// Token: 0x06000003 RID: 3 RVA: 0x00002062 File Offset: 0x00000262
		[STAThread]
		private static void Main(string[] args)
		{
			Application.EnableVisualStyles();
			Application.SetCompatibleTextRenderingDefault(false);
			// 059：只允许开一个（桌面双击、平台拉起，谁先开都行）。已经开着时再开，不另起一份（两份会重复写台账），
			// 而是叫已经开着的那份弹到前面来——平台拉起的是最小化的，用户双击桌面图标就能把它叫出来
			// 146：平台带 --inbox 拉起的是「收件模式」，桌面双击的是「剪贴板模式」，两种各只许开一份、两种可以同时开
			bool inbox = Array.Exists(args ?? new string[0], a => string.Equals(a, "--inbox", StringComparison.OrdinalIgnoreCase));
			bool created;
			Mutex single = new Mutex(true, inbox ? "CaseClipboardAssistant_Inbox" : "CaseClipboardAssistant_Single", out created);
			EventWaitHandle showMe = new EventWaitHandle(false, EventResetMode.AutoReset, inbox ? "CaseClipboardAssistant_ShowInbox" : "CaseClipboardAssistant_Show");
			if (!created)
			{
				showMe.Set();
				return;
			}
			MainForm form = new MainForm(inbox);
			Thread listener = new Thread(delegate ()
			{
				while (true)
				{
					showMe.WaitOne();
					try
					{
						form.BeginInvoke((MethodInvoker)delegate
						{
							form.Show();
							if (form.WindowState == FormWindowState.Minimized) form.WindowState = FormWindowState.Normal;
							form.TopMost = true;
							form.Activate();
							form.TopMost = false;
						});
					}
					catch { }
				}
			});
			listener.IsBackground = true;
			listener.Start();
			Application.Run(form);
			GC.KeepAlive(single);
		}
	}
}
