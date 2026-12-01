using System;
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
			Application.Run(new MainForm());
		}
	}
}
