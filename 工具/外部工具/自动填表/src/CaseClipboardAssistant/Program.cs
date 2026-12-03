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
		private static void Main()
		{
			Application.EnableVisualStyles();
			Application.SetCompatibleTextRenderingDefault(false);
			// 059：只允许开一个（桌面双击、平台拉起，谁先开都行）。已经开着时再开，不另起一份（两份会重复写台账），
			// 而是叫已经开着的那份弹到前面来——平台拉起的是最小化的，用户双击桌面图标就能把它叫出来
			bool created;
			Mutex single = new Mutex(true, "CaseClipboardAssistant_Single", out created);
			EventWaitHandle showMe = new EventWaitHandle(false, EventResetMode.AutoReset, "CaseClipboardAssistant_Show");
			if (!created)
			{
				showMe.Set();
				return;
			}
			MainForm form = new MainForm();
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
