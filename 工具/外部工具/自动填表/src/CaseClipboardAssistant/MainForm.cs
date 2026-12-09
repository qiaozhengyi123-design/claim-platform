using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Linq.Expressions;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.CSharp.RuntimeBinder;

namespace CaseClipboardAssistant
{
	// Token: 0x02000005 RID: 5
	public class MainForm : Form
	{
		// Token: 0x06000004 RID: 4
		[DllImport("user32.dll", SetLastError = true)]
		private static extern bool AddClipboardFormatListener(IntPtr hwnd);

		// Token: 0x06000005 RID: 5
		[DllImport("user32.dll", SetLastError = true)]
		private static extern bool RemoveClipboardFormatListener(IntPtr hwnd);

		// Token: 0x06000006 RID: 6
		[DllImport("user32.dll")]
		private static extern bool FlashWindowEx(ref MainForm.FLASHWINFO pwfi);

		// Token: 0x06000007 RID: 7
		[DllImport("user32.dll")]
		private static extern bool EnumWindows(MainForm.EnumWindowsProc callback, IntPtr lParam);

		// Token: 0x06000008 RID: 8
		[DllImport("user32.dll")]
		private static extern bool IsWindowVisible(IntPtr hwnd);

		// Token: 0x06000009 RID: 9
		[DllImport("user32.dll", CharSet = CharSet.Unicode)]
		private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);

		// Token: 0x0600000A RID: 10
		[DllImport("user32.dll")]
		private static extern int GetWindowTextLength(IntPtr hwnd);

		// Token: 0x0600000B RID: 11
		[DllImport("user32.dll")]
		private static extern IntPtr GetForegroundWindow();

		// Token: 0x0600000C RID: 12
		[DllImport("user32.dll")]
		private static extern bool SetForegroundWindow(IntPtr hwnd);

		// Token: 0x0600000D RID: 13
		[DllImport("user32.dll")]
		private static extern bool BringWindowToTop(IntPtr hwnd);

		// Token: 0x0600000E RID: 14 RVA: 0x00002088 File Offset: 0x00000288
		// 146：两种模式，两条线互不牵连（用户 12-09：平台不稳动不动挂；收件夹线卡住时剪贴板线不能跟着停，反之亦然）。
		//   收件模式（平台拉起，带 --inbox）：只处理收件夹整包，不听剪贴板，每 30 秒写一次心跳文件给平台看门狗；
		//   剪贴板模式（桌面双击，不带参数）：只管手动复制 / Chrome 插件整包，不碰收件夹。
		//   两份同时要写台账时用全局写入锁排队（WriteToExcel）。日志、去重签名各写各的文件。
		public MainForm(bool inboxMode = false)
		{
			this.inboxMode = inboxMode;
			this.LoadConfig();
			this.logPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, inboxMode ? "diagnostic-log-inbox.txt" : "diagnostic-log.txt");
			this.signaturePath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, inboxMode ? "last-successful-write-inbox.txt" : "last-successful-write.txt");
			this.LoadLastSuccessfulSignature();
			this.BuildUi();
			if (inboxMode)
			{
				this.Text += "（平台收件专用）";
				// 157：收件模式后台静默跑（用户 12-09：跟自动初审一样不弹到前台）——不显示窗口、不进任务栏；先建好窗口句柄，定时器和单实例唤醒照常
				this.ShowInTaskbar = false;
				// 157修（DSH 12-09）：原 `IntPtr unused = this.Handle;` 在真机一启动就 0xc0000005 崩（clr.dll），去掉；句柄交给 Application.Run 建，SetVisibleCore 恒 false 照样静默
			}
			this.Log(string.Concat(new string[] { (inboxMode ? "程序启动（收件模式）。" : "程序启动（剪贴板模式）。") + "workbookName=", this.workbookName, " workbookPath=", this.workbookPath, " sheetName=", this.sheetName }));
			if (!inboxMode)
			{
				MainForm.AddClipboardFormatListener(base.Handle);
			}
			this.fallbackTimer.Interval = this.pollInterval;
			this.fallbackTimer.Tick += delegate(object param0, EventArgs param1)
			{
				if (!this.inboxMode)
				{
					this.ProcessClipboard(false);
				}
				this.ProcessPendingWrite();
				if (this.inboxMode)
				{
					this.ProcessInbox();
					this.WriteHeartbeat();
				}
			};
			this.fallbackTimer.Start();
		}

		// 157：收件模式永远不显示（Application.Run、再次双击叫它出来都不会弹窗）
		protected override void SetVisibleCore(bool value)
		{
			base.SetVisibleCore(this.inboxMode ? false : value);
		}

		// Token: 0x0600000F RID: 15 RVA: 0x00002338 File Offset: 0x00000538
		protected override void OnFormClosed(FormClosedEventArgs e)
		{
			this.Log("程序关闭。");
			MainForm.RemoveClipboardFormatListener(base.Handle);
			base.OnFormClosed(e);
		}

		// Token: 0x06000010 RID: 16 RVA: 0x00002358 File Offset: 0x00000558
		protected override void WndProc(ref Message m)
		{
			base.WndProc(ref m);
			if (m.Msg == 797 && !this.inboxMode)
			{
				this.ProcessClipboard(true);
			}
		}

		// Token: 0x06000011 RID: 17 RVA: 0x00002378 File Offset: 0x00000578
		private void LoadConfig()
		{
			string text = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "config.ini");
			if (!File.Exists(text))
			{
				return;
			}
			foreach (string text2 in File.ReadAllLines(text))
			{
				string text3 = text2.Trim();
				if (text3.Length != 0 && !text3.StartsWith("#"))
				{
					int num = text3.IndexOf('=');
					if (num > 0)
					{
						string text4 = text3.Substring(0, num).Trim();
						string text5 = text3.Substring(num + 1).Trim();
						if (text4.Equals("workbook_name", StringComparison.OrdinalIgnoreCase))
						{
							this.workbookName = text5;
						}
						if (text4.Equals("workbook_path", StringComparison.OrdinalIgnoreCase))
						{
							this.workbookPath = text5;
						}
						if (text4.Equals("sheet_name", StringComparison.OrdinalIgnoreCase))
						{
							this.sheetName = text5;
						}
						if (text4.Equals("inbox_dir", StringComparison.OrdinalIgnoreCase))
						{
							this.inboxDir = text5;
						}
						int num2;
						if (text4.Equals("poll_interval_ms", StringComparison.OrdinalIgnoreCase) && int.TryParse(text5, out num2))
						{
							this.pollInterval = num2;
						}
					}
				}
			}
		}

		// Token: 0x06000012 RID: 18 RVA: 0x00002484 File Offset: 0x00000684
		private void SaveConfig()
		{
			string text = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "config.ini");
			File.WriteAllLines(text, new List<string>
			{
				"workbook_name=" + this.workbookName,
				"workbook_path=" + this.workbookPath,
				"sheet_name=" + this.sheetName,
				"poll_interval_ms=" + this.pollInterval,
				"inbox_dir=" + this.inboxDir
			}.ToArray());
		}

		// Token: 0x06000013 RID: 19 RVA: 0x00002554 File Offset: 0x00000754
		private void BuildUi()
		{
			this.Text = "新系统理赔登记复制自动入表工具";
			base.Size = new Size(780, 465);
			this.MinimumSize = new Size(720, 430);
			this.Font = new Font("Microsoft YaHei UI", 9f);
			base.StartPosition = FormStartPosition.CenterScreen;
			this.AllowDrop = true;
			base.DragEnter += this.MainForm_DragEnter;
			base.DragDrop += this.MainForm_DragDrop;
			this.statusLabel.Text = "等待复制立案号：格式 LA + 18位数字";
			this.statusLabel.Font = new Font(this.Font, FontStyle.Bold);
			this.statusLabel.Location = new Point(16, 16);
			this.statusLabel.Size = new Size(590, 28);
			this.pauseCheckBox.Text = "暂停监听";
			this.pauseCheckBox.Location = new Point(640, 16);
			this.pauseCheckBox.Size = new Size(100, 28);
			this.infoLabel.Location = new Point(16, 50);
			this.infoLabel.Size = new Size(730, 54);
			this.listView.Location = new Point(16, 110);
			this.listView.Size = new Size(730, 220);
			this.listView.View = View.Details;
			this.listView.FullRowSelect = true;
			this.listView.Columns.Add("字段", 170);
			this.listView.Columns.Add("当前内容", 520);
			foreach (string text in this.fields)
			{
				ListViewItem listViewItem = new ListViewItem(text);
				listViewItem.Name = text;
				listViewItem.SubItems.Add("");
				this.listView.Items.Add(listViewItem);
			}
			this.clearButton.Text = "清空当前案件";
			this.clearButton.Location = new Point(16, 344);
			this.clearButton.Size = new Size(120, 32);
			this.clearButton.Click += delegate(object param0, EventArgs param1)
			{
				this.ClearCurrent("已清空当前案件，等待复制立案号。");
			};
			this.resetButton.Text = "重新监听当前剪贴板";
			this.resetButton.Location = new Point(150, 344);
			this.resetButton.Size = new Size(150, 32);
			this.resetButton.Click += delegate(object param0, EventArgs param1)
			{
				this.lastClipboard = "";
				this.SetStatus("已允许重新读取当前剪贴板");
			};
			this.manualWriteButton.Text = "手动写入当前信息";
			this.manualWriteButton.Location = new Point(314, 344);
			this.manualWriteButton.Size = new Size(145, 32);
			this.manualWriteButton.Click += delegate(object param0, EventArgs param1)
			{
				this.ManualWriteCurrent();
			};
			this.reconnectButton.Text = "重连表格";
			this.reconnectButton.Location = new Point(474, 344);
			this.reconnectButton.Size = new Size(90, 32);
			this.reconnectButton.Click += delegate(object param0, EventArgs param1)
			{
				this.ReconnectWorkbookNow();
			};
			this.copyLogButton.Text = "复制排查日志";
			this.copyLogButton.Location = new Point(578, 344);
			this.copyLogButton.Size = new Size(120, 32);
			this.copyLogButton.Click += delegate(object param0, EventArgs param1)
			{
				this.CopyDiagnosticLog();
			};
			Label label = new Label();
			label.Location = new Point(16, 388);
			label.Size = new Size(730, 40);
			label.ForeColor = Color.DimGray;
			label.Text = "把登记表拖进窗口可锁定目标文件。本版只接收 Chrome 插件整包；普通复制案号/文字会被忽略。";
			base.Controls.Add(this.statusLabel);
			base.Controls.Add(this.pauseCheckBox);
			base.Controls.Add(this.infoLabel);
			base.Controls.Add(this.listView);
			base.Controls.Add(this.clearButton);
			base.Controls.Add(this.resetButton);
			base.Controls.Add(this.manualWriteButton);
			base.Controls.Add(this.reconnectButton);
			base.Controls.Add(this.copyLogButton);
			base.Controls.Add(label);
			this.UpdateUi();
		}

		// Token: 0x06000014 RID: 20 RVA: 0x000029F7 File Offset: 0x00000BF7
		private void MainForm_DragEnter(object sender, DragEventArgs e)
		{
			if (e.Data.GetDataPresent(DataFormats.FileDrop))
			{
				e.Effect = DragDropEffects.Copy;
			}
		}

		// Token: 0x06000015 RID: 21 RVA: 0x00002A14 File Offset: 0x00000C14
		private void MainForm_DragDrop(object sender, DragEventArgs e)
		{
			string[] array = (string[])e.Data.GetData(DataFormats.FileDrop);
			if (array == null || array.Length == 0)
			{
				return;
			}
			string text = array[0];
			if (!text.EndsWith(".xlsx", StringComparison.OrdinalIgnoreCase) && !text.EndsWith(".xlsm", StringComparison.OrdinalIgnoreCase))
			{
				this.ShowAlert("文件类型不正确", "请拖入 Excel 登记表文件。");
				return;
			}
			this.workbookPath = text;
			this.workbookName = Path.GetFileName(text);
			this.lockedWorkbookObject = null;
			this.SaveConfig();
			this.UpdateUi();
			this.Log("拖拽锁定目标文件。workbookName=" + this.workbookName + " workbookPath=" + this.workbookPath);
			this.SetStatus("已锁定目标文件：" + this.workbookName);
		}

		// 041：收件夹入口。平台自动初审跑完把 7 项整包写成 .txt 放进收件夹，这里按时间顺序一件件交给原来的整包处理，
		// 不经过剪贴板（不和用户复制粘贴打架）。上一件没写完/待重试时不取下一件。
		private void ProcessInbox()
		{
			if (this.pauseCheckBox.Checked || this.isWriting || this.pendingAutoWrite || this.isProcessingClipboard || this.values.Count > 0)
			{
				return;
			}
			if (DateTime.Now < this.inboxPauseUntil)
			{
				return;
			}
			if ((DateTime.Now - this.lastInboxScan).TotalMilliseconds < 1000.0)
			{
				return;
			}
			this.lastInboxScan = DateTime.Now;
			string dir = string.IsNullOrWhiteSpace(this.inboxDir) ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "智能体平台总工作区", "台账收件") : this.inboxDir;
			string file;
			try
			{
				if (!Directory.Exists(dir))
				{
					return;
				}
				file = Directory.GetFiles(dir, "*.txt").OrderBy(f => File.GetLastWriteTime(f)).FirstOrDefault();
			}
			catch
			{
				return;
			}
			if (file == null)
			{
				return;
			}
			string text;
			try
			{
				text = File.ReadAllText(file, Encoding.UTF8);
				string done = Path.Combine(dir, "已处理");
				Directory.CreateDirectory(done);
				string target = Path.Combine(done, DateTime.Now.ToString("yyyyMMdd-HHmmss-") + Path.GetFileName(file));
				File.Move(file, target);
				this.inboxDoneFile = target;
				this.inboxSourceFile = file;
			}
			catch (Exception ex)
			{
				this.Log("收件夹读取失败：" + ex.Message);
				return;
			}
			if (!MainForm.IsAssistantBlock(text))
			{
				this.Log("收件夹文件不是整包，已跳过：" + Path.GetFileName(file));
				return;
			}
			this.Log("收件夹收到整包：" + Path.GetFileName(file));
			this.isProcessingClipboard = true;
			try
			{
				this.HandleAssistantBlock(text.Trim());
			}
			finally
			{
				this.isProcessingClipboard = false;
			}
		}

		// Token: 0x06000016 RID: 22 RVA: 0x00002AD0 File Offset: 0x00000CD0
		private void ProcessClipboard(bool immediate)
		{
			if (this.pauseCheckBox.Checked)
			{
				return;
			}
			if (this.isProcessingClipboard)
			{
				return;
			}
			if (!Clipboard.ContainsText())
			{
				return;
			}
			string text = Clipboard.GetText();
			string text2 = (MainForm.IsAssistantBlock(text) ? text.Trim() : MainForm.Clean(text));
			string text3 = (MainForm.IsAssistantBlock(text) ? MainForm.NormalizeBlockForCompare(text) : text2);
			if (text3.Length == 0 || text3 == this.lastClipboard)
			{
				return;
			}
			this.lastClipboard = text3;
			this.isProcessingClipboard = true;
			try
			{
				this.HandleCopiedText(text2);
				base.Update();
				Application.DoEvents();
			}
			finally
			{
				this.isProcessingClipboard = false;
			}
		}

		// Token: 0x06000017 RID: 23 RVA: 0x00002B7C File Offset: 0x00000D7C
		private void HandleCopiedText(string text)
		{
			if (MainForm.IsAssistantBlock(text))
			{
				this.HandleAssistantBlock(text);
				return;
			}
			this.SetStatus("已忽略普通剪贴板内容；当前仅接收 Chrome 插件整包。");
		}

		// Token: 0x06000018 RID: 24 RVA: 0x00002B9C File Offset: 0x00000D9C
		private void HandleAssistantBlock(string blockText)
		{
			Dictionary<string, string> dictionary = this.ParseAssistantBlock(blockText);
			if (dictionary.Count == 0)
			{
				this.SetStatus("已忽略：插件整包为空。");
				return;
			}
			string text = (dictionary.ContainsKey("立案号") ? dictionary["立案号"] : "");
			this.Log("收到插件整包。incomingCaseNo=" + text + " fields=" + string.Join(",", dictionary.Keys));
			if (!string.IsNullOrEmpty(text) && !MainForm.IsCaseNo(text))
			{
				this.Log("插件整包立案号格式错误：" + text);
				this.ShowAlert("插件整包校验", "整包中的立案号格式不正确：\n" + text);
				return;
			}
			if (!string.IsNullOrEmpty(text) && this.values.ContainsKey("立案号") && !this.values["立案号"].Equals(text, StringComparison.OrdinalIgnoreCase))
			{
				if (this.pendingAutoWrite)
				{
					this.Log("拦截新立案号：当前案件仍在等待WPS退出单元格编辑并写入。current=" + this.values["立案号"] + " incoming=" + text);
					this.ShowAlert("当前案件等待写入", string.Concat(new string[]
					{
						"上一条案件正在等待WPS退出单元格编辑并自动写入。\n\n当前立案号：",
						this.values["立案号"],
						"\n新立案号：",
						text,
						"\n\n程序已保留整包信息，请稍候，不会切换或覆盖。"
					}));
					this.SetStatus("当前案件仍在等待WPS退出编辑并写入，已拦截新立案号。");
					return;
				}
				if (!this.IsComplete())
				{
					this.Log(string.Concat(new string[]
					{
						"拦截新立案号。current=",
						this.values["立案号"],
						" incoming=",
						text,
						" missing=",
						string.Join("、", this.GetMissingFields())
					}));
					this.ShowAlert("信息尚未获取完毕", string.Concat(new string[]
					{
						"信息尚未获取完毕，请继续审核。\n\n当前立案号：",
						this.values["立案号"],
						"\n新立案号：",
						text,
						"\n缺少：",
						string.Join("、", this.GetMissingFields()),
						"\n\n已保留当前进度，未切换到新立案号。"
					}));
					this.SetStatus("信息尚未获取完毕，已拦截新立案号并保留当前进度。");
					return;
				}
				this.values.Clear();
			}
			foreach (string text2 in this.fields)
			{
				if (dictionary.ContainsKey(text2))
				{
					string text3 = dictionary[text2];
					if (!string.IsNullOrEmpty(text3) && (!(text2 == "立案号") || MainForm.IsCaseNo(text3)) && ((!(text2 == "出险人") && !(text2 == "投保人") && !(text2 == "业务员")) || MainForm.IsPersonName(text3)) && (!(text2 == "理赔类型") || !(text3 != "医疗") || !(text3 != "非医疗")) && (!(text2 == "案件类型") || !(text3 != "普通") || !(text3 != "简易")))
					{
						this.values[text2] = text3;
					}
				}
			}
			this.UpdateUi();
			if (!this.IsComplete())
			{
				this.Log("整包信息未齐全。missing=" + string.Join("、", this.GetMissingFields()));
				this.SetStatus("已接收插件整包，仍缺少：" + string.Join("、", this.GetMissingFields()));
				return;
			}
			string text4 = this.BuildCurrentWriteSignature();
			if (text4 == this.lastSuccessfulWriteSignature)
			{
				this.Log("忽略重复整包：内容与上次成功写入完全一致。caseNo=" + this.values["立案号"]);
				this.SetStatus("已忽略重复整包：该案件内容刚刚成功写入过。");
				return;
			}
			this.Log("整包信息齐全，准备写入。caseNo=" + this.values["立案号"]);
			this.SetStatus("已接收插件整包，7项齐全，准备写入表格。");
			this.TryWriteIfComplete();
		}

		// Token: 0x06000019 RID: 25 RVA: 0x00002FA0 File Offset: 0x000011A0
		private Dictionary<string, string> ParseAssistantBlock(string blockText)
		{
			Dictionary<string, string> dictionary = new Dictionary<string, string>();
			using (StringReader stringReader = new StringReader(blockText))
			{
				string text;
				while ((text = stringReader.ReadLine()) != null)
				{
					text = text.Trim();
					if (text.Length != 0 && !text.Equals("CLAIM_ASSISTANT_V1", StringComparison.OrdinalIgnoreCase))
					{
						int num = text.IndexOf('=');
						if (num > 0)
						{
							string text2 = MainForm.Clean(text.Substring(0, num));
							string text3 = MainForm.Clean(text.Substring(num + 1));
							foreach (string text4 in this.fields)
							{
								if (text2.Equals(text4, StringComparison.OrdinalIgnoreCase))
								{
									dictionary[text4] = text3;
									break;
								}
							}
						}
					}
				}
			}
			return dictionary;
		}

		// Token: 0x0600001A RID: 26 RVA: 0x0000306C File Offset: 0x0000126C
		private void StartNewCase(string caseNo)
		{
			if (this.values.ContainsKey("立案号") && !this.IsComplete())
			{
				this.ShowAlert("案件未完成", "上一条案件未完成，缺少：\n" + string.Join("、", this.GetMissingFields()) + "\n\n已保留当前进度，未切换到新立案号。");
				this.SetStatus("上一条案件未完成，已暂停切换并保留当前进度。");
				return;
			}
			this.values.Clear();
			this.values["立案号"] = caseNo;
			this.UpdateUi();
			this.SetStatus("已识别立案号，等待出险人。");
		}

		// Token: 0x0600001B RID: 27 RVA: 0x000030F8 File Offset: 0x000012F8
		private void TryWriteIfComplete()
		{
			if (!this.IsComplete() || this.isWriting)
			{
				return;
			}
			this.isWriting = true;
			try
			{
				int num = this.WriteToExcel();
				this.lastSuccessfulWriteSignature = this.BuildCurrentWriteSignature();
				this.SaveLastSuccessfulSignature();
				this.pendingAutoWrite = false;
				this.inboxDoneFile = null;
				this.inboxSourceFile = null;
				this.ClearCurrentSilent();
				this.SetStatus(string.Concat(new object[]
				{
					"7项齐全，已写入立案台账第 ",
					num,
					" 行；当前内容已清空，等待下一条立案号。",
					this.FormatWriteWarning()
				}));
			}
			catch (SpreadsheetEditModeException ex)
			{
				this.SchedulePendingWrite(ex.Message);
			}
			catch (WorkbookSaveException ex3)
			{
				this.Log("本条未保存成功，已保留整包并转入后台重试。reason=" + ex3.Message);
				this.SchedulePendingWrite(ex3.Message, "这一条还没保存进表格，已原样保留；程序会自动重试，请不要关闭工具。");
			}
			catch (Exception ex2)
			{
				this.ShowAlert("写入失败", ex2.Message);
				this.SetStatus("写入失败：" + ex2.Message);
				this.RequeueInbox("写入失败：" + ex2.Message);
			}
			finally
			{
				this.isWriting = false;
			}
		}

		// 147：收件模式写不进台账（找不到 WPS 窗口等），把这件从 已处理 挪回收件夹、清掉手上的，1 分钟后再试；
		// 不再「先挪进已处理、写失败就丢了」（12-09 0646）。剪贴板模式不受影响
		private void RequeueInbox(string reason)
		{
			if (!this.inboxMode || string.IsNullOrEmpty(this.inboxDoneFile))
			{
				return;
			}
			try
			{
				if (File.Exists(this.inboxDoneFile) && !File.Exists(this.inboxSourceFile))
				{
					File.Move(this.inboxDoneFile, this.inboxSourceFile);
				}
				this.Log("收件模式：这件没写进台账，已退回收件夹，1 分钟后再试。" + reason);
			}
			catch (Exception ex)
			{
				this.Log("收件模式：退回收件夹失败：" + ex.Message);
			}
			this.inboxDoneFile = null;
			this.inboxSourceFile = null;
			this.inboxPauseUntil = DateTime.Now.AddMinutes(1.0);
			this.ClearCurrentSilent();
		}

		// Token: 0x0600001C RID: 28 RVA: 0x000031E8 File Offset: 0x000013E8
		private void ManualWriteCurrent()
		{
			if (!this.IsComplete())
			{
				this.ShowAlert("当前信息不完整", "当前信息还没齐全，缺少：\n" + string.Join("、", this.GetMissingFields()));
				this.SetStatus("手动写入已取消：当前信息不完整。");
				return;
			}
			try
			{
				if (!this.isWriting)
				{
					this.isWriting = true;
					int num = this.WriteToExcel();
					this.lastSuccessfulWriteSignature = this.BuildCurrentWriteSignature();
					this.SaveLastSuccessfulSignature();
					this.pendingAutoWrite = false;
					this.ClearCurrentSilent();
					this.SetStatus(string.Concat(new object[]
					{
						"手动写入成功，已写入立案台账第 ",
						num,
						" 行；当前内容已清空。",
						this.FormatWriteWarning()
					}));
				}
			}
			catch (SpreadsheetEditModeException ex)
			{
				this.SchedulePendingWrite(ex.Message);
			}
			catch (WorkbookSaveException ex3)
			{
				this.Log("手动写入未保存成功，已保留整包并转入后台重试。reason=" + ex3.Message);
				this.SchedulePendingWrite(ex3.Message, "这一条还没保存进表格，已原样保留；程序会自动重试，请不要关闭工具。");
			}
			catch (Exception ex2)
			{
				this.ShowAlert("手动写入失败", ex2.Message);
				this.SetStatus("手动写入失败：" + ex2.Message);
			}
			finally
			{
				this.isWriting = false;
			}
		}

		// Token: 0x0600001D RID: 29 RVA: 0x0000330C File Offset: 0x0000150C
		private void SchedulePendingWrite(string reason)
		{
			this.SchedulePendingWrite(reason, "检测到WPS正在编辑单元格；已自动按Enter结束编辑，整包已保留，将继续自动写入。");
		}

		private void SchedulePendingWrite(string reason, string statusMessage)
		{
			if (!this.pendingAutoWrite)
			{
				this.pendingSince = DateTime.Now;
			}
			if (this.inboxMode && (DateTime.Now - this.pendingSince).TotalMinutes > 5.0)
			{
				this.RequeueInbox("后台重试 5 分钟仍没写进去：" + reason);
				return;
			}
			this.pendingAutoWrite = true;
			this.nextPendingWriteAt = DateTime.Now.AddSeconds(1.5);
			this.Log("已保留整包并进入后台重试。reason=" + reason);
			this.SetStatus(statusMessage);
		}

		// Token: 0x0600001E RID: 30 RVA: 0x00003358 File Offset: 0x00001558
		private void ProcessPendingWrite()
		{
			if (!this.pendingAutoWrite || this.isWriting || !this.IsComplete() || DateTime.Now < this.nextPendingWriteAt)
			{
				return;
			}
			this.nextPendingWriteAt = DateTime.Now.AddSeconds(2.0);
			this.Log("后台重试当前整包。caseNo=" + this.values["立案号"]);
			this.TryWriteIfComplete();
		}

		// Token: 0x0600001F RID: 31 RVA: 0x000033D4 File Offset: 0x000015D4
		// 146：两份填表（收件模式 / 剪贴板模式）同时要写同一个台账时排队，不抢同一行；等 20 秒还轮不到就保留整包、稍后自动重试
		private static readonly Mutex WriteLock = new Mutex(false, "CaseClipboardAssistant_WriteLock");

		private int WriteToExcel()
		{
			bool got;
			try
			{
				got = MainForm.WriteLock.WaitOne(20000);
			}
			catch (AbandonedMutexException)
			{
				got = true;   // 另一份写到一半被关掉了，锁归我
			}
			if (!got)
			{
				throw new WorkbookSaveException("另一个填表窗口正在写台账，等它写完自动重试");
			}
			try
			{
				return this.WriteToExcelLocked();
			}
			finally
			{
				try
				{
					MainForm.WriteLock.ReleaseMutex();
				}
				catch
				{
				}
			}
		}

		private void WriteHeartbeat()
		{
			if ((DateTime.Now - this.lastHeartbeat).TotalSeconds < 30.0)
			{
				return;
			}
			this.lastHeartbeat = DateTime.Now;
			try
			{
				File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "inbox-heartbeat.txt"), DateTime.Now.ToString("s"));
			}
			catch
			{
			}
		}

		private int WriteToExcelLocked()
		{
			Exception ex = null;
			this.lastWriteWarning = "";
			this.autoOpenAttemptedForCurrentWrite = false;
			this.Log(string.Concat(new string[]
			{
				"开始写入。caseNo=",
				this.values.ContainsKey("立案号") ? this.values["立案号"] : "",
				" workbookName=",
				this.workbookName,
				" workbookPath=",
				this.workbookPath
			}));
			for (int i = 1; i <= 4; i++)
			{
				try
				{
					this.Log("写入尝试第 " + i + " 次。");
					return this.WriteToExcelOnce();
				}
				catch (Exception ex2)
				{
					ex = ex2;
					this.Log(string.Concat(new object[]
					{
						"写入尝试失败，第 ",
						i,
						" 次：",
						this.DescribeException(ex2)
					}));
					if (ex2 is WorkbookSaveException)
					{
						throw;
					}
					if (i == 4)
					{
						break;
					}
					if (ex2 is SpreadsheetEditModeException)
					{
						this.SetStatus("检测到WPS正在编辑单元格，正在自动按Enter结束编辑并重试...");
						this.TryExitSpreadsheetCellEditMode();
					}
					else if (ex2 is WorkbookNotFoundException)
					{
						this.SetStatus("WPS表格连接失效，正在自动重连第 " + (i + 1) + " 次...");
						this.ForceReconnectSpreadsheetApps();
					}
					else
					{
						this.SetStatus("写入遇到表格忙/自动保存刷新，正在第 " + (i + 1) + " 次重试...");
					}
					Application.DoEvents();
					Thread.Sleep(450 * i);
				}
			}
			if (ex is SpreadsheetEditModeException)
			{
				throw new SpreadsheetEditModeException("WPS仍处于单元格编辑状态，程序已保留当前整包并将在后台继续重试。");
			}
			throw new Exception("多次尝试写入仍失败：" + ((ex == null) ? "未知错误" : ex.Message));
		}

		// Token: 0x06000020 RID: 32 RVA: 0x000035A4 File Offset: 0x000017A4
		private int WriteToExcelOnce()
		{
			DateTime writeStartedAt = DateTime.Now;
			object obj = null;
			object obj2 = this.FindWorkbookAcrossApplications(out obj);
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site9 == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site9 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			Func<CallSite, object, bool> target = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site9.Target;
			CallSite __p__Site = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site9;
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitea == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitea = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.None, ExpressionType.Equal, typeof(MainForm), new CSharpArgumentInfo[]
				{
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.Constant, null)
				}));
			}
			if (target(__p__Site, MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitea.Target(MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitea, obj2, null)))
			{
				throw new WorkbookNotFoundException("没有从已打开的 WPS/Excel 窗口中识别到目标登记表。程序已自动尝试重连；如果仍失败，请关闭重复的小表格窗口，只保留一个登记表窗口后点“重连表格”或“手动写入当前信息”。");
			}
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Siteb == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Siteb = CallSite<Func<CallSite, object, string, object>>.Create(Binder.GetIndex(CSharpBinderFlags.None, typeof(MainForm), new CSharpArgumentInfo[]
				{
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
				}));
			}
			Func<CallSite, object, string, object> target2 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Siteb.Target;
			CallSite __p__Siteb = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Siteb;
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitec == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitec = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.ResultIndexed, "Worksheets", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			object obj3 = target2(__p__Siteb, MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitec.Target(MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitec, obj2), this.sheetName);
			this.lockedWorkbookObject = obj2;
			string text = this.values["立案号"];
			string text2 = text.Substring(text.Length - 4);
			this.Log("已匹配工作簿，开始查找B列后四位。suffix=" + text2);
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sited == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sited = CallSite<Func<CallSite, object, int>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(int), typeof(MainForm)));
			}
			Func<CallSite, object, int> target3 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sited.Target;
			CallSite __p__Sited = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sited;
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitee == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitee = CallSite<Func<CallSite, MainForm, object, string, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName, "FindRowBySuffix", null, typeof(MainForm), new CSharpArgumentInfo[]
				{
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
				}));
			}
			int num = target3(__p__Sited, MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitee.Target(MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitee, this, obj3, text2));
			if (num <= 0)
			{
				throw new Exception("B列没有找到后四位 " + text2 + "。");
			}
			this.Log("找到写入行。row=" + num);
			foreach (KeyValuePair<string, int> keyValuePair in this.columnMap)
			{
				if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitef == null)
				{
					MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitef = CallSite<Func<CallSite, object, string, object>>.Create(Binder.SetMember(CSharpBinderFlags.None, "Value", typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
					}));
				}
				Func<CallSite, object, string, object> target4 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitef.Target;
				CallSite __p__Sitef = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Sitef;
				if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site10 == null)
				{
					MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site10 = CallSite<Func<CallSite, object, int, int, object>>.Create(Binder.GetIndex(CSharpBinderFlags.None, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
					}));
				}
				Func<CallSite, object, int, int, object> target5 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site10.Target;
				CallSite __p__Site2 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site10;
				if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site11 == null)
				{
					MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site11 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.ResultIndexed, "Cells", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				target4(__p__Sitef, target5(__p__Site2, MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site11.Target(MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site11, obj3), num, keyValuePair.Value), this.values[keyValuePair.Key]);
				this.Log(string.Concat(new object[]
				{
					"写入单元格。field=",
					keyValuePair.Key,
					" col=",
					keyValuePair.Value,
					" value=",
					this.values[keyValuePair.Key]
				}));
			}
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site12 == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site12 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			Func<CallSite, object, bool> target6 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site12.Target;
			CallSite __p__Site3 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site12;
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site13 == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site13 = CallSite<Func<CallSite, object, object>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.Not, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			Func<CallSite, object, object> target7 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site13.Target;
			CallSite __p__Site4 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site13;
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site14 == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site14 = CallSite<Func<CallSite, MainForm, object, int, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName, "VerifyWrittenValues", null, typeof(MainForm), new CSharpArgumentInfo[]
				{
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
				}));
			}
			if (target6(__p__Site3, target7(__p__Site4, MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site14.Target(MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site14, this, obj3, num))))
			{
				this.Log("写入后校验失败。row=" + num);
				throw new Exception("写入后校验失败，WPS没有接收本次内容。请等待自动保存结束后重新锁定，再点“手动写入当前信息”。");
			}
			this.Log("写入后校验通过。row=" + num);
			string text3 = "";
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site15 == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site15 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			Func<CallSite, object, bool> target8 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site15.Target;
			CallSite __p__Site5 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site15;
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site16 == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site16 = CallSite<Func<CallSite, object, object>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.Not, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			Func<CallSite, object, object> target9 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site16.Target;
			CallSite __p__Site6 = MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site16;
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site18 == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site18 = CallSite<MainForm._WriteToExcelOnce_o__SiteContainer8.__q__SiteDelegate17>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName, "TrySaveWorkbook", null, typeof(MainForm), new CSharpArgumentInfo[]
				{
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.IsOut, null)
				}));
			}
			if (target8(__p__Site5, target9(__p__Site6, MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site18.Target(MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site18, this, obj2, out text3))))
			{
				this.lastWriteWarning = text3;
				this.Log("保存工作簿未成功，本条不视为写入完成。warning=" + text3);
				throw new WorkbookSaveException("表格没有保存成功（" + text3 + "）");
			}
			if (!this.VerifyWorkbookSavedOnDisk(writeStartedAt))
			{
				this.Log("保存接口返回成功，但文件修改时间未更新，判定未真正落盘。");
				throw new WorkbookSaveException("表格没有真正保存进文件");
			}
			if (MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site19 == null)
			{
				MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site19 = CallSite<Action<CallSite, MainForm, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName | CSharpBinderFlags.ResultDiscarded, "RelockWorkbook", null, typeof(MainForm), new CSharpArgumentInfo[]
				{
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
				}));
			}
			MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site19.Target(MainForm._WriteToExcelOnce_o__SiteContainer8.__p__Site19, this, obj2);
			this.Log("写入流程完成。row=" + num);
			return num;
		}

		// Token: 0x06000021 RID: 33 RVA: 0x00003CEC File Offset: 0x00001EEC
		private string FormatWriteWarning()
		{
			if (!string.IsNullOrEmpty(this.lastWriteWarning))
			{
				return "（" + this.lastWriteWarning + "）";
			}
			return "";
		}

		// Token: 0x06000022 RID: 34 RVA: 0x00003D18 File Offset: 0x00001F18
		private string BuildCurrentWriteSignature()
		{
			List<string> list = new List<string>();
			foreach (string text in this.fields)
			{
				list.Add(text + "=" + (this.values.ContainsKey(text) ? this.CleanValue(this.values[text]) : ""));
			}
			return string.Join("|", list.ToArray());
		}

		// Token: 0x06000023 RID: 35 RVA: 0x00003D8C File Offset: 0x00001F8C
		private void LoadLastSuccessfulSignature()
		{
			try
			{
				if (File.Exists(this.signaturePath))
				{
					this.lastSuccessfulWriteSignature = File.ReadAllText(this.signaturePath).Trim();
				}
			}
			catch
			{
				this.lastSuccessfulWriteSignature = "";
			}
		}

		// Token: 0x06000024 RID: 36 RVA: 0x00003DDC File Offset: 0x00001FDC
		private void SaveLastSuccessfulSignature()
		{
			try
			{
				File.WriteAllText(this.signaturePath, this.lastSuccessfulWriteSignature ?? "");
			}
			catch (Exception ex)
			{
				this.Log("保存最近成功整包签名失败：" + this.DescribeException(ex));
			}
		}

		// Token: 0x06000025 RID: 37 RVA: 0x00003E30 File Offset: 0x00002030
		private void RelockWorkbook(dynamic workbook)
		{
			try
			{
				if (MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1b == null)
				{
					MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1b = CallSite<Func<CallSite, object, string>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(string), typeof(MainForm)));
				}
				Func<CallSite, object, string> target = MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1b.Target;
				CallSite __p__Site1b = MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1b;
				if (MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1c == null)
				{
					MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1c = CallSite<Func<CallSite, Type, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.None, "ToString", null, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.IsStaticType, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
					}));
				}
				Func<CallSite, Type, object, object> target2 = MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1c.Target;
				CallSite __p__Site1c = MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1c;
				Type typeFromHandle = typeof(Convert);
				if (MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1d == null)
				{
					MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1d = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "FullName", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				string text = target(__p__Site1b, target2(__p__Site1c, typeFromHandle, MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1d.Target(MainForm._RelockWorkbook_o__SiteContainer1a.__p__Site1d, workbook)));
				if (!string.IsNullOrEmpty(text))
				{
					this.workbookPath = text;
					this.workbookName = Path.GetFileName(text);
					this.SaveConfig();
					this.UpdateUi();
				}
			}
			catch
			{
				this.Log("重新锁定工作簿FullName失败，保留旧路径。");
			}
		}

		// Token: 0x06000026 RID: 38 RVA: 0x00003F84 File Offset: 0x00002184
		private void ReconnectWorkbookNow()
		{
			try
			{
				object obj = null;
				object obj2 = this.FindWorkbookAcrossApplications(out obj);
				if (MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site1f == null)
				{
					MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site1f = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, bool> target = MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site1f.Target;
				CallSite __p__Site1f = MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site1f;
				if (MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site20 == null)
				{
					MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site20 = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.None, ExpressionType.Equal, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.Constant, null)
					}));
				}
				if (target(__p__Site1f, MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site20.Target(MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site20, obj2, null)))
				{
					this.ShowAlert("重连失败", "仍没有连接到目标登记表。请确认登记表窗口没有处于编辑单元格状态，并只保留一个登记表窗口。");
					this.SetStatus("重连失败：未识别到目标登记表。");
				}
				else
				{
					if (MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site21 == null)
					{
						MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site21 = CallSite<Action<CallSite, MainForm, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName | CSharpBinderFlags.ResultDiscarded, "RelockWorkbook", null, typeof(MainForm), new CSharpArgumentInfo[]
						{
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
						}));
					}
					MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site21.Target(MainForm._ReconnectWorkbookNow_o__SiteContainer1e.__p__Site21, this, obj2);
					this.SetStatus("已重新连接目标登记表：" + this.workbookName);
				}
			}
			catch (Exception ex)
			{
				this.ShowAlert("重连失败", ex.Message);
				this.SetStatus("重连失败：" + ex.Message);
			}
		}

		// Token: 0x06000027 RID: 39 RVA: 0x00004120 File Offset: 0x00002320
		private List<object> FindSpreadsheetApplications()
		{
			List<object> list = new List<object>();
			foreach (string text in this.spreadsheetProgIds)
			{
				try
				{
					object activeObject = Marshal.GetActiveObject(text);
					if (activeObject != null)
					{
						bool flag = false;
						foreach (object obj in list)
						{
							if (object.ReferenceEquals(obj, activeObject))
							{
								flag = true;
								break;
							}
						}
						if (!flag)
						{
							list.Add(activeObject);
							this.Log("找到表格程序实例。progId=" + text);
						}
						else
						{
							this.Log("忽略重复的表格程序连接。progId=" + text);
						}
					}
				}
				catch (Exception ex)
				{
					this.Log("未取得表格程序实例。progId=" + text + " error=" + this.DescribeException(ex));
				}
			}
			this.Log("表格程序实例数量：" + list.Count);
			return list;
		}

		// Token: 0x06000028 RID: 40 RVA: 0x0000422C File Offset: 0x0000242C
		private dynamic FindWorkbookAcrossApplications(out object matchedApplication)
		{
			matchedApplication = null;
			object obj = this.TryGetCachedWorkbook();
			if (MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site23 == null)
			{
				MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site23 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			Func<CallSite, object, bool> target = MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site23.Target;
			CallSite __p__Site = MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site23;
			if (MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site24 == null)
			{
				MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site24 = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.None, ExpressionType.NotEqual, typeof(MainForm), new CSharpArgumentInfo[]
				{
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.Constant, null)
				}));
			}
			if (target(__p__Site, MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site24.Target(MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site24, obj, null)))
			{
				try
				{
					if (MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site25 == null)
					{
						MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site25 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Application", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
					}
					matchedApplication = MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site25.Target(MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site25, obj);
				}
				catch
				{
				}
				this.Log("使用上次已验证的工作簿连接。");
				return obj;
			}
			List<object> list = this.FindSpreadsheetApplications();
			this.Log("开始在已打开的表格程序中查找目标工作簿。targetName=" + this.workbookName + " targetPath=" + this.workbookPath);
			foreach (object obj2 in list)
			{
				object obj3 = this.FindWorkbook(obj2);
				if (MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site26 == null)
				{
					MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site26 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, bool> target2 = MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site26.Target;
				CallSite __p__Site2 = MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site26;
				if (MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site27 == null)
				{
					MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site27 = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.None, ExpressionType.NotEqual, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.Constant, null)
					}));
				}
				if (target2(__p__Site2, MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site27.Target(MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site27, obj3, null)))
				{
					matchedApplication = obj2;
					this.lockedWorkbookObject = obj3;
					this.Log("找到目标工作簿。");
					return obj3;
				}
			}
			object obj4 = this.TryReconnectWorkbookInExistingApps(list, out matchedApplication);
			if (MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site28 == null)
			{
				MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site28 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			Func<CallSite, object, bool> target3 = MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site28.Target;
			CallSite __p__Site3 = MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site28;
			if (MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site29 == null)
			{
				MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site29 = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.None, ExpressionType.NotEqual, typeof(MainForm), new CSharpArgumentInfo[]
				{
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.Constant, null)
				}));
			}
			if (target3(__p__Site3, MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site29.Target(MainForm._FindWorkbookAcrossApplications_o__SiteContainer22.__p__Site29, obj4, null)))
			{
				this.lockedWorkbookObject = obj4;
				this.Log("自动重连成功，已重新取得目标工作簿。");
				return obj4;
			}
			this.Log("未在已打开的表格程序中找到目标工作簿。");
			return null;
		}

		// Token: 0x06000029 RID: 41 RVA: 0x00004568 File Offset: 0x00002768
		private dynamic TryReconnectWorkbookInExistingApps(List<object> apps, out object matchedApplication)
		{
			matchedApplication = null;
			if (string.IsNullOrEmpty(this.workbookPath) || !File.Exists(this.workbookPath))
			{
				this.Log("跳过自动重连：锁定路径为空或文件不存在。path=" + this.workbookPath);
				return null;
			}
			apps.Clear();
			apps = null;
			this.ForceReconnectSpreadsheetApps();
			List<object> list = this.FindSpreadsheetApplications();
			this.Log("已重新获取表格程序连接，开始第二次查找目标工作簿。");
			foreach (object obj in list)
			{
				object obj2 = this.FindWorkbook(obj);
				if (MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2b == null)
				{
					MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2b = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, bool> target = MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2b.Target;
				CallSite __p__Site2b = MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2b;
				if (MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2c == null)
				{
					MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2c = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.None, ExpressionType.NotEqual, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.Constant, null)
					}));
				}
				if (target(__p__Site2b, MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2c.Target(MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2c, obj2, null)))
				{
					matchedApplication = obj;
					return obj2;
				}
			}
			if (this.autoOpenAttemptedForCurrentWrite)
			{
				return null;
			}
			if (list.Count == 0)
			{
				this.Log("没有检测到已打开的表格程序，跳过按路径绑定，避免新开隐藏实例。");
				return null;
			}
			this.autoOpenAttemptedForCurrentWrite = true;
			object obj3 = this.TryGetObjectByPath(this.workbookPath);
			if (obj3 != null && !this.IsLiveSpreadsheetApp(obj3))
			{
				this.Log("按路径绑定到的表格实例不可见，已放弃该连接。");
				obj3 = null;
			}
			if (MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2d == null)
			{
				MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2d = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			Func<CallSite, object, bool> target2 = MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2d.Target;
			CallSite __p__Site2d = MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2d;
			if (MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2e == null)
			{
				MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2e = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.None, ExpressionType.NotEqual, typeof(MainForm), new CSharpArgumentInfo[]
				{
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.Constant, null)
				}));
			}
			object obj4 = MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2e.Target(MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2e, obj3, null);
			if (MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2f == null)
			{
				MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2f = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsFalse, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			object obj6;
			if (!MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2f.Target(MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site2f, obj4))
			{
				if (MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site30 == null)
				{
					MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site30 = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.BinaryOperationLogical, ExpressionType.And, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
					}));
				}
				Func<CallSite, object, object, object> target3 = MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site30.Target;
				CallSite __p__Site = MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site30;
				object obj5 = obj4;
				if (MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site31 == null)
				{
					MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site31 = CallSite<Func<CallSite, MainForm, object, string, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName, "WorkbookHasSheet", null, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
					}));
				}
				obj6 = target3(__p__Site, obj5, MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site31.Target(MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site31, this, obj3, this.sheetName));
			}
			else
			{
				obj6 = obj4;
			}
			if (target2(__p__Site2d, obj6))
			{
				try
				{
					if (MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site32 == null)
					{
						MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site32 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Application", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
					}
					matchedApplication = MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site32.Target(MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site32, obj3);
				}
				catch
				{
				}
				return obj3;
			}
			foreach (object obj7 in list)
			{
				object obj8 = this.TryOpenWorkbookInExistingApp(obj7, this.workbookPath);
				if (MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site33 == null)
				{
					MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site33 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, bool> target4 = MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site33.Target;
				CallSite __p__Site2 = MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site33;
				if (MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site34 == null)
				{
					MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site34 = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.None, ExpressionType.NotEqual, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.Constant, null)
					}));
				}
				if (target4(__p__Site2, MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site34.Target(MainForm._TryReconnectWorkbookInExistingApps_o__SiteContainer2a.__p__Site34, obj8, null)))
				{
					matchedApplication = obj7;
					return obj8;
				}
			}
			return null;
		}

		// Token: 0x0600002A RID: 42 RVA: 0x00004A14 File Offset: 0x00002C14
		private dynamic TryGetCachedWorkbook()
		{
			if (this.lockedWorkbookObject == null)
			{
				return null;
			}
			object obj2;
			try
			{
				object obj = this.lockedWorkbookObject;
				if (MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site36 == null)
				{
					MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site36 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, bool> target = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site36.Target;
				CallSite __p__Site = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site36;
				if (MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site37 == null)
				{
					MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site37 = CallSite<Func<CallSite, object, object>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.Not, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, object> target2 = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site37.Target;
				CallSite __p__Site2 = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site37;
				if (MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site38 == null)
				{
					MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site38 = CallSite<Func<CallSite, MainForm, object, string, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName, "WorkbookHasSheet", null, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
					}));
				}
				if (target(__p__Site, target2(__p__Site2, MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site38.Target(MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site38, this, obj, this.sheetName))))
				{
					this.lockedWorkbookObject = null;
					obj2 = null;
				}
				else
				{
					string text = "";
					string text2 = "";
					try
					{
						if (MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site39 == null)
						{
							MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site39 = CallSite<Func<CallSite, object, string>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(string), typeof(MainForm)));
						}
						Func<CallSite, object, string> target3 = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site39.Target;
						CallSite __p__Site3 = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site39;
						if (MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3a == null)
						{
							MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3a = CallSite<Func<CallSite, Type, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.None, "ToString", null, typeof(MainForm), new CSharpArgumentInfo[]
							{
								CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.IsStaticType, null),
								CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
							}));
						}
						Func<CallSite, Type, object, object> target4 = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3a.Target;
						CallSite __p__Site3a = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3a;
						Type typeFromHandle = typeof(Convert);
						if (MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3b == null)
						{
							MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3b = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "FullName", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
						}
						text = target3(__p__Site3, target4(__p__Site3a, typeFromHandle, MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3b.Target(MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3b, obj)));
					}
					catch
					{
					}
					try
					{
						if (MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3c == null)
						{
							MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3c = CallSite<Func<CallSite, object, string>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(string), typeof(MainForm)));
						}
						Func<CallSite, object, string> target5 = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3c.Target;
						CallSite __p__Site3c = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3c;
						if (MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3d == null)
						{
							MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3d = CallSite<Func<CallSite, Type, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.None, "ToString", null, typeof(MainForm), new CSharpArgumentInfo[]
							{
								CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.IsStaticType, null),
								CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
							}));
						}
						Func<CallSite, Type, object, object> target6 = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3d.Target;
						CallSite __p__Site3d = MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3d;
						Type typeFromHandle2 = typeof(Convert);
						if (MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3e == null)
						{
							MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3e = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Name", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
						}
						text2 = target5(__p__Site3c, target6(__p__Site3d, typeFromHandle2, MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3e.Target(MainForm._TryGetCachedWorkbook_o__SiteContainer35.__p__Site3e, obj)));
					}
					catch
					{
					}
					if (!string.IsNullOrEmpty(text) && !string.IsNullOrEmpty(this.workbookPath) && !this.SamePath(text, this.workbookPath))
					{
						this.lockedWorkbookObject = null;
						obj2 = null;
					}
					else if (!string.IsNullOrEmpty(text2) && !text2.Equals(this.workbookName, StringComparison.OrdinalIgnoreCase) && (string.IsNullOrEmpty(text) || !Path.GetFileName(text).Equals(this.workbookName, StringComparison.OrdinalIgnoreCase)))
					{
						this.lockedWorkbookObject = null;
						obj2 = null;
					}
					else
					{
						obj2 = obj;
					}
				}
			}
			catch (Exception ex)
			{
				this.Log("上次工作簿连接已失效。error=" + this.DescribeException(ex));
				this.lockedWorkbookObject = null;
				obj2 = null;
			}
			return obj2;
		}

		// Token: 0x0600002B RID: 43 RVA: 0x00004E34 File Offset: 0x00003034
		private dynamic TryGetObjectByPath(string path)
		{
			try
			{
				object obj = Marshal.BindToMoniker(path);
				if (obj != null)
				{
					this.Log("Marshal.BindToMoniker 按路径重连成功。path=" + path);
					return obj;
				}
			}
			catch (Exception ex)
			{
				this.Log("Marshal.BindToMoniker 按路径重连失败。error=" + this.DescribeException(ex));
			}
			return null;
		}

		// Token: 0x0600002C RID: 44 RVA: 0x00004E90 File Offset: 0x00003090
		private dynamic TryOpenWorkbookInExistingApp(object spreadsheetApp, string path)
		{
			object obj2;
			try
			{
				if (MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site40 == null)
				{
					MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site40 = CallSite<Func<CallSite, object, string, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.None, "Open", null, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
					}));
				}
				Func<CallSite, object, string, object> target = MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site40.Target;
				CallSite __p__Site = MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site40;
				if (MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site41 == null)
				{
					MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site41 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Workbooks", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				object obj = target(__p__Site, MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site41.Target(MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site41, spreadsheetApp), path);
				Thread.Sleep(300);
				if (MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site42 == null)
				{
					MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site42 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, bool> target2 = MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site42.Target;
				CallSite __p__Site2 = MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site42;
				if (MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site43 == null)
				{
					MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site43 = CallSite<Func<CallSite, object, object>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.Not, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, object> target3 = MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site43.Target;
				CallSite __p__Site3 = MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site43;
				if (MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site44 == null)
				{
					MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site44 = CallSite<Func<CallSite, MainForm, object, string, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName, "WorkbookHasSheet", null, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
					}));
				}
				if (target2(__p__Site2, target3(__p__Site3, MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site44.Target(MainForm._TryOpenWorkbookInExistingApp_o__SiteContainer3f.__p__Site44, this, obj, this.sheetName))))
				{
					this.Log("按路径打开的工作簿不含目标工作表，放弃该连接。path=" + path);
					obj2 = null;
				}
				else
				{
					this.Log("已在现有表格程序内按路径重连工作簿。path=" + path);
					obj2 = obj;
				}
			}
			catch (Exception ex)
			{
				this.Log("现有表格程序内按路径重连失败。error=" + this.DescribeException(ex));
				obj2 = null;
			}
			return obj2;
		}

		// Token: 0x0600002D RID: 45 RVA: 0x000050C4 File Offset: 0x000032C4
		private void ForceReconnectSpreadsheetApps()
		{
			try
			{
				GC.Collect();
				GC.WaitForPendingFinalizers();
				GC.Collect();
				Thread.Sleep(250);
				this.Log("已释放旧COM引用并等待重新连接。");
			}
			catch (Exception ex)
			{
				this.Log("释放旧COM引用失败：" + this.DescribeException(ex));
			}
		}

		// Token: 0x0600002E RID: 46 RVA: 0x00005124 File Offset: 0x00003324
		private dynamic FindWorkbook(object excelObject)
		{
			object obj = null;
			int num = 0;
			int num2 = 0;
			if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site46 == null)
			{
				MainForm._FindWorkbook_o__SiteContainer45.__p__Site46 = CallSite<Func<CallSite, object, IEnumerable>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(IEnumerable), typeof(MainForm)));
			}
			Func<CallSite, object, IEnumerable> target = MainForm._FindWorkbook_o__SiteContainer45.__p__Site46.Target;
			CallSite __p__Site = MainForm._FindWorkbook_o__SiteContainer45.__p__Site46;
			if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site47 == null)
			{
				MainForm._FindWorkbook_o__SiteContainer45.__p__Site47 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Workbooks", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			foreach (object obj2 in target(__p__Site, MainForm._FindWorkbook_o__SiteContainer45.__p__Site47.Target(MainForm._FindWorkbook_o__SiteContainer45.__p__Site47, excelObject)))
			{
				num++;
				string text = "";
				string text2 = "";
				try
				{
					if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site48 == null)
					{
						MainForm._FindWorkbook_o__SiteContainer45.__p__Site48 = CallSite<Func<CallSite, object, string>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(string), typeof(MainForm)));
					}
					Func<CallSite, object, string> target2 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site48.Target;
					CallSite __p__Site2 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site48;
					if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site49 == null)
					{
						MainForm._FindWorkbook_o__SiteContainer45.__p__Site49 = CallSite<Func<CallSite, Type, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.None, "ToString", null, typeof(MainForm), new CSharpArgumentInfo[]
						{
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.IsStaticType, null),
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
						}));
					}
					Func<CallSite, Type, object, object> target3 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site49.Target;
					CallSite __p__Site3 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site49;
					Type typeFromHandle = typeof(Convert);
					if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site4a == null)
					{
						MainForm._FindWorkbook_o__SiteContainer45.__p__Site4a = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Name", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
					}
					text = target2(__p__Site2, target3(__p__Site3, typeFromHandle, MainForm._FindWorkbook_o__SiteContainer45.__p__Site4a.Target(MainForm._FindWorkbook_o__SiteContainer45.__p__Site4a, obj2)));
				}
				catch
				{
				}
				try
				{
					if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site4b == null)
					{
						MainForm._FindWorkbook_o__SiteContainer45.__p__Site4b = CallSite<Func<CallSite, object, string>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(string), typeof(MainForm)));
					}
					Func<CallSite, object, string> target4 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site4b.Target;
					CallSite __p__Site4b = MainForm._FindWorkbook_o__SiteContainer45.__p__Site4b;
					if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site4c == null)
					{
						MainForm._FindWorkbook_o__SiteContainer45.__p__Site4c = CallSite<Func<CallSite, Type, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.None, "ToString", null, typeof(MainForm), new CSharpArgumentInfo[]
						{
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.IsStaticType, null),
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
						}));
					}
					Func<CallSite, Type, object, object> target5 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site4c.Target;
					CallSite __p__Site4c = MainForm._FindWorkbook_o__SiteContainer45.__p__Site4c;
					Type typeFromHandle2 = typeof(Convert);
					if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site4d == null)
					{
						MainForm._FindWorkbook_o__SiteContainer45.__p__Site4d = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "FullName", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
					}
					text2 = target4(__p__Site4b, target5(__p__Site4c, typeFromHandle2, MainForm._FindWorkbook_o__SiteContainer45.__p__Site4d.Target(MainForm._FindWorkbook_o__SiteContainer45.__p__Site4d, obj2)));
				}
				catch
				{
				}
				if (string.IsNullOrEmpty(text) && string.IsNullOrEmpty(text2))
				{
					num2++;
				}
				this.Log("检查工作簿。name=" + text + " fullName=" + text2);
				if (!string.IsNullOrEmpty(this.workbookPath) && this.SamePath(text2, this.workbookPath))
				{
					this.Log("按完整路径匹配工作簿。");
					return obj2;
				}
				if (text.Equals(this.workbookName, StringComparison.OrdinalIgnoreCase))
				{
					this.Log("按工作簿名匹配工作簿。");
					return obj2;
				}
				if (!string.IsNullOrEmpty(text2) && Path.GetFileName(text2).Equals(this.workbookName, StringComparison.OrdinalIgnoreCase))
				{
					this.Log("按FullName文件名匹配工作簿。");
					return obj2;
				}
				if (!string.IsNullOrEmpty(text) && text.IndexOf(this.workbookName, StringComparison.OrdinalIgnoreCase) >= 0)
				{
					this.Log("按包含工作簿名匹配工作簿。");
					return obj2;
				}
				if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site4e == null)
				{
					MainForm._FindWorkbook_o__SiteContainer45.__p__Site4e = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, bool> target6 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site4e.Target;
				CallSite __p__Site4e = MainForm._FindWorkbook_o__SiteContainer45.__p__Site4e;
				if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site4f == null)
				{
					MainForm._FindWorkbook_o__SiteContainer45.__p__Site4f = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.None, ExpressionType.Equal, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.Constant, null)
					}));
				}
				object obj3 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site4f.Target(MainForm._FindWorkbook_o__SiteContainer45.__p__Site4f, obj, null);
				if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site50 == null)
				{
					MainForm._FindWorkbook_o__SiteContainer45.__p__Site50 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsFalse, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				object obj5;
				if (!MainForm._FindWorkbook_o__SiteContainer45.__p__Site50.Target(MainForm._FindWorkbook_o__SiteContainer45.__p__Site50, obj3))
				{
					if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site51 == null)
					{
						MainForm._FindWorkbook_o__SiteContainer45.__p__Site51 = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.BinaryOperationLogical, ExpressionType.And, typeof(MainForm), new CSharpArgumentInfo[]
						{
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
						}));
					}
					Func<CallSite, object, object, object> target7 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site51.Target;
					CallSite __p__Site4 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site51;
					object obj4 = obj3;
					if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site52 == null)
					{
						MainForm._FindWorkbook_o__SiteContainer45.__p__Site52 = CallSite<Func<CallSite, MainForm, object, string, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName, "WorkbookHasSheet", null, typeof(MainForm), new CSharpArgumentInfo[]
						{
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
						}));
					}
					obj5 = target7(__p__Site4, obj4, MainForm._FindWorkbook_o__SiteContainer45.__p__Site52.Target(MainForm._FindWorkbook_o__SiteContainer45.__p__Site52, this, obj2, this.sheetName));
				}
				else
				{
					obj5 = obj3;
				}
				if (target6(__p__Site4e, obj5))
				{
					this.Log("发现包含目标工作表的候选工作簿。name=" + text);
					obj = obj2;
				}
			}
			this.Log("当前表格程序工作簿数量：" + num);
			if (num > 0 && num2 == num)
			{
				this.Log("工作簿存在但名称和路径全部不可读，判定WPS处于单元格编辑模式。");
				throw new SpreadsheetEditModeException("目标登记表正在编辑单元格，WPS暂时拒绝外部读取。");
			}
			if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site53 == null)
			{
				MainForm._FindWorkbook_o__SiteContainer45.__p__Site53 = CallSite<Func<CallSite, object, bool>>.Create(Binder.UnaryOperation(CSharpBinderFlags.None, ExpressionType.IsTrue, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
			}
			Func<CallSite, object, bool> target8 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site53.Target;
			CallSite __p__Site5 = MainForm._FindWorkbook_o__SiteContainer45.__p__Site53;
			if (MainForm._FindWorkbook_o__SiteContainer45.__p__Site54 == null)
			{
				MainForm._FindWorkbook_o__SiteContainer45.__p__Site54 = CallSite<Func<CallSite, object, object, object>>.Create(Binder.BinaryOperation(CSharpBinderFlags.None, ExpressionType.NotEqual, typeof(MainForm), new CSharpArgumentInfo[]
				{
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
					CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.Constant, null)
				}));
			}
			if (target8(__p__Site5, MainForm._FindWorkbook_o__SiteContainer45.__p__Site54.Target(MainForm._FindWorkbook_o__SiteContainer45.__p__Site54, obj, null)))
			{
				this.Log("使用包含目标工作表的候选工作簿。");
				return obj;
			}
			return null;
		}

		// Token: 0x0600002F RID: 47 RVA: 0x00005804 File Offset: 0x00003A04
		private bool TryExitSpreadsheetCellEditMode()
		{
			IntPtr foregroundWindow = MainForm.GetForegroundWindow();
			IntPtr intPtr = this.FindWorkbookWindow();
			if (intPtr == IntPtr.Zero)
			{
				this.Log("自动退出编辑失败：没有找到标题包含目标工作簿名的可见窗口。");
				return false;
			}
			bool flag;
			try
			{
				MainForm.BringWindowToTop(intPtr);
				MainForm.SetForegroundWindow(intPtr);
				Thread.Sleep(180);
				SendKeys.SendWait("{ENTER}");
				Thread.Sleep(500);
				this.Log("已向目标登记表发送Enter，提交当前单元格编辑。");
				flag = true;
			}
			catch (Exception ex)
			{
				this.Log("自动发送Enter失败：" + this.DescribeException(ex));
				flag = false;
			}
			finally
			{
				if (foregroundWindow != IntPtr.Zero && foregroundWindow != intPtr)
				{
					MainForm.SetForegroundWindow(foregroundWindow);
				}
			}
			return flag;
		}

		// Token: 0x06000030 RID: 48 RVA: 0x00005970 File Offset: 0x00003B70
		private IntPtr FindWorkbookWindow()
		{
			IntPtr result = IntPtr.Zero;
			string fileName = (string.IsNullOrEmpty(this.workbookName) ? Path.GetFileName(this.workbookPath) : this.workbookName);
			string baseName = (string.IsNullOrEmpty(fileName) ? "新系统理赔登记" : Path.GetFileNameWithoutExtension(fileName));
			MainForm.EnumWindows(delegate(IntPtr hwnd, IntPtr lParam)
			{
				if (!MainForm.IsWindowVisible(hwnd))
				{
					return true;
				}
				int windowTextLength = MainForm.GetWindowTextLength(hwnd);
				if (windowTextLength <= 0)
				{
					return true;
				}
				StringBuilder stringBuilder = new StringBuilder(windowTextLength + 1);
				MainForm.GetWindowText(hwnd, stringBuilder, stringBuilder.Capacity);
				string text = stringBuilder.ToString();
				if ((!string.IsNullOrEmpty(fileName) && text.IndexOf(fileName, StringComparison.OrdinalIgnoreCase) >= 0) || (!string.IsNullOrEmpty(baseName) && text.IndexOf(baseName, StringComparison.OrdinalIgnoreCase) >= 0))
				{
					result = hwnd;
					this.Log("找到目标登记表窗口。title=" + text);
					return false;
				}
				return true;
			}, IntPtr.Zero);
			return result;
		}

		// Token: 0x06000031 RID: 49 RVA: 0x00005A00 File Offset: 0x00003C00
		private bool WorkbookHasSheet(dynamic workbook, string targetSheetName)
		{
			try
			{
				if (MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site59 == null)
				{
					MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site59 = CallSite<Func<CallSite, object, IEnumerable>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(IEnumerable), typeof(MainForm)));
				}
				Func<CallSite, object, IEnumerable> target = MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site59.Target;
				CallSite __p__Site = MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site59;
				if (MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5a == null)
				{
					MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5a = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Worksheets", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				foreach (object obj in target(__p__Site, MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5a.Target(MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5a, workbook)))
				{
					string text = "";
					try
					{
						if (MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5b == null)
						{
							MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5b = CallSite<Func<CallSite, object, string>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(string), typeof(MainForm)));
						}
						Func<CallSite, object, string> target2 = MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5b.Target;
						CallSite __p__Site5b = MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5b;
						if (MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5c == null)
						{
							MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5c = CallSite<Func<CallSite, Type, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.None, "ToString", null, typeof(MainForm), new CSharpArgumentInfo[]
							{
								CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.IsStaticType, null),
								CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
							}));
						}
						Func<CallSite, Type, object, object> target3 = MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5c.Target;
						CallSite __p__Site5c = MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5c;
						Type typeFromHandle = typeof(Convert);
						if (MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5d == null)
						{
							MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5d = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Name", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
						}
						text = target2(__p__Site5b, target3(__p__Site5c, typeFromHandle, MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5d.Target(MainForm._WorkbookHasSheet_o__SiteContainer58.__p__Site5d, obj)));
					}
					catch
					{
					}
					if (text.Equals(targetSheetName, StringComparison.OrdinalIgnoreCase))
					{
						return true;
					}
				}
			}
			catch
			{
			}
			return false;
		}

		// Token: 0x06000032 RID: 50 RVA: 0x00005C34 File Offset: 0x00003E34
		private bool VerifyWrittenValues(dynamic worksheet, int row)
		{
			bool flag;
			try
			{
				foreach (KeyValuePair<string, int> keyValuePair in this.columnMap)
				{
					string text = this.CleanValue(this.values[keyValuePair.Key]);
					if (MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site5f == null)
					{
						MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site5f = CallSite<Func<CallSite, object, string>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(string), typeof(MainForm)));
					}
					Func<CallSite, object, string> target = MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site5f.Target;
					CallSite __p__Site5f = MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site5f;
					if (MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site60 == null)
					{
						MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site60 = CallSite<Func<CallSite, MainForm, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName, "CleanValue", null, typeof(MainForm), new CSharpArgumentInfo[]
						{
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
						}));
					}
					Func<CallSite, MainForm, object, object> target2 = MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site60.Target;
					CallSite __p__Site = MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site60;
					if (MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site61 == null)
					{
						MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site61 = CallSite<Func<CallSite, Type, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.None, "ToString", null, typeof(MainForm), new CSharpArgumentInfo[]
						{
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.IsStaticType, null),
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
						}));
					}
					Func<CallSite, Type, object, object> target3 = MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site61.Target;
					CallSite __p__Site2 = MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site61;
					Type typeFromHandle = typeof(Convert);
					if (MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site62 == null)
					{
						MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site62 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Value", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
					}
					Func<CallSite, object, object> target4 = MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site62.Target;
					CallSite __p__Site3 = MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site62;
					if (MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site63 == null)
					{
						MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site63 = CallSite<Func<CallSite, object, int, int, object>>.Create(Binder.GetIndex(CSharpBinderFlags.None, typeof(MainForm), new CSharpArgumentInfo[]
						{
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
							CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
						}));
					}
					Func<CallSite, object, int, int, object> target5 = MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site63.Target;
					CallSite __p__Site4 = MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site63;
					if (MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site64 == null)
					{
						MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site64 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.ResultIndexed, "Cells", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
					}
					string text2 = target(__p__Site5f, target2(__p__Site, this, target3(__p__Site2, typeFromHandle, target4(__p__Site3, target5(__p__Site4, MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site64.Target(MainForm._VerifyWrittenValues_o__SiteContainer5e.__p__Site64, worksheet), row, keyValuePair.Value)))));
					if (!string.Equals(text, text2, StringComparison.Ordinal))
					{
						return false;
					}
				}
				flag = true;
			}
			catch
			{
				flag = false;
			}
			return flag;
		}

		// Token: 0x06000033 RID: 51 RVA: 0x00005EE8 File Offset: 0x000040E8
		private string CleanValue(string value)
		{
			if (string.IsNullOrEmpty(value))
			{
				return "";
			}
			return value.Replace(" ", "").Replace("\r", "").Replace("\n", "")
				.Replace("\t", "")
				.Trim();
		}

		// Token: 0x06000034 RID: 52 RVA: 0x00005F48 File Offset: 0x00004148
		private bool TrySaveWorkbook(dynamic workbook, out string warning)
		{
			warning = "";
			for (int i = 1; i <= 4; i++)
			{
				try
				{
					if (MainForm._TrySaveWorkbook_o__SiteContainer65.__p__Site66 == null)
					{
						MainForm._TrySaveWorkbook_o__SiteContainer65.__p__Site66 = CallSite<Action<CallSite, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.ResultDiscarded, "Save", null, typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
					}
					MainForm._TrySaveWorkbook_o__SiteContainer65.__p__Site66.Target(MainForm._TrySaveWorkbook_o__SiteContainer65.__p__Site66, workbook);
					this.Log("保存工作簿成功。attempt=" + i);
					return true;
				}
				catch (Exception ex)
				{
					this.Log(string.Concat(new object[]
					{
						"保存工作簿失败。attempt=",
						i,
						" error=",
						this.DescribeException(ex)
					}));
					Application.DoEvents();
					Thread.Sleep(350 * i);
				}
			}
			warning = "已写入单元格，但WPS保存接口报错，通常是自动保存/同步占用；请以表格显示为准";
			return false;
		}

		private bool VerifyWorkbookSavedOnDisk(DateTime writeStartedAt)
		{
			try
			{
				if (string.IsNullOrEmpty(this.workbookPath) || !File.Exists(this.workbookPath))
				{
					return false;
				}
				DateTime lastWriteTime = File.GetLastWriteTime(this.workbookPath);
				this.Log(string.Concat(new object[]
				{
					"落盘校验。lastWrite=",
					lastWriteTime.ToString("yyyy-MM-dd HH:mm:ss.fff"),
					" writeStarted=",
					writeStartedAt.ToString("yyyy-MM-dd HH:mm:ss.fff")
				}));
				return lastWriteTime >= writeStartedAt.AddSeconds(-5.0);
			}
			catch
			{
				return true;
			}
		}

		private bool IsLiveSpreadsheetApp(object workbook)
		{
			try
			{
				dynamic val = workbook;
				dynamic val2 = val.Application;
				bool flag = val2.Visible;
				if (!flag)
				{
					this.Log("目标工作簿所在的表格实例不可见，判定为后台新开实例。");
				}
				return flag;
			}
			catch
			{
				return true;
			}
		}

		// Token: 0x06000035 RID: 53 RVA: 0x00006044 File Offset: 0x00004244
		private bool SamePath(string left, string right)
		{
			bool flag;
			try
			{
				if (string.IsNullOrEmpty(left) || string.IsNullOrEmpty(right))
				{
					flag = false;
				}
				else
				{
					flag = Path.GetFullPath(left).TrimEnd(new char[] { '\\' }).Equals(Path.GetFullPath(right).TrimEnd(new char[] { '\\' }), StringComparison.OrdinalIgnoreCase);
				}
			}
			catch
			{
				flag = string.Equals(left, right, StringComparison.OrdinalIgnoreCase);
			}
			return flag;
		}

		// Token: 0x06000036 RID: 54 RVA: 0x000060BC File Offset: 0x000042BC
		private int FindRowBySuffix(dynamic worksheet, string suffix)
		{
			int num = 5000;
			try
			{
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site68 == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site68 = CallSite<Func<CallSite, object, int>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(int), typeof(MainForm)));
				}
				Func<CallSite, object, int> target = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site68.Target;
				CallSite __p__Site = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site68;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site69 == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site69 = CallSite<Func<CallSite, Type, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.None, "ToInt32", null, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.IsStaticType, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
					}));
				}
				Func<CallSite, Type, object, object> target2 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site69.Target;
				CallSite __p__Site2 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site69;
				Type typeFromHandle = typeof(Convert);
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6a == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6a = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Row", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, object> target3 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6a.Target;
				CallSite __p__Site6a = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6a;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6b == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6b = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "UsedRange", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				int num2 = target(__p__Site, target2(__p__Site2, typeFromHandle, target3(__p__Site6a, MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6b.Target(MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6b, worksheet))));
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6c == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6c = CallSite<Func<CallSite, object, int>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(int), typeof(MainForm)));
				}
				Func<CallSite, object, int> target4 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6c.Target;
				CallSite __p__Site6c = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6c;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6d == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6d = CallSite<Func<CallSite, Type, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.None, "ToInt32", null, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.IsStaticType, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
					}));
				}
				Func<CallSite, Type, object, object> target5 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6d.Target;
				CallSite __p__Site6d = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6d;
				Type typeFromHandle2 = typeof(Convert);
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6e == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6e = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Count", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, object> target6 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6e.Target;
				CallSite __p__Site6e = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6e;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6f == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6f = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Rows", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, object> target7 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6f.Target;
				CallSite __p__Site6f = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site6f;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site70 == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site70 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "UsedRange", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				int num3 = target4(__p__Site6c, target5(__p__Site6d, typeFromHandle2, target6(__p__Site6e, target7(__p__Site6f, MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site70.Target(MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site70, worksheet)))));
				num = Math.Max(num, num2 + num3 + 1000);
			}
			catch
			{
			}
			try
			{
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site71 == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site71 = CallSite<Func<CallSite, object, int, int, object>>.Create(Binder.GetIndex(CSharpBinderFlags.None, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType | CSharpArgumentInfoFlags.Constant, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
					}));
				}
				Func<CallSite, object, int, int, object> target8 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site71.Target;
				CallSite __p__Site3 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site71;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site72 == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site72 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.ResultIndexed, "Cells", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				object obj = target8(__p__Site3, MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site72.Target(MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site72, worksheet), 3, this.suffixColumn);
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site73 == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site73 = CallSite<Func<CallSite, object, int, int, object>>.Create(Binder.GetIndex(CSharpBinderFlags.None, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
					}));
				}
				Func<CallSite, object, int, int, object> target9 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site73.Target;
				CallSite __p__Site4 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site73;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site74 == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site74 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.ResultIndexed, "Cells", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				object obj2 = target9(__p__Site4, MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site74.Target(MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site74, worksheet), num, this.suffixColumn);
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site75 == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site75 = CallSite<Func<CallSite, object, object, object, object>>.Create(Binder.GetIndex(CSharpBinderFlags.None, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
					}));
				}
				Func<CallSite, object, object, object, object> target10 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site75.Target;
				CallSite __p__Site5 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site75;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site76 == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site76 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.ResultIndexed, "Range", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				object obj3 = target10(__p__Site5, MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site76.Target(MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site76, worksheet), obj, obj2);
				object obj4;
				try
				{
					if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site77 == null)
					{
						MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site77 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Value2", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
					}
					obj4 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site77.Target(MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site77, obj3);
				}
				catch
				{
					if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site78 == null)
					{
						MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site78 = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Value", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
					}
					obj4 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site78.Target(MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site78, obj3);
				}
				Array array = obj4 as Array;
				if (array != null && array.Rank == 2)
				{
					int lowerBound = array.GetLowerBound(0);
					int upperBound = array.GetUpperBound(0);
					int lowerBound2 = array.GetLowerBound(1);
					for (int i = lowerBound; i <= upperBound; i++)
					{
						if (MainForm.NormalizeSuffix(array.GetValue(i, lowerBound2)) == suffix)
						{
							this.Log("B列批量读取定位成功。scanned=" + (i - lowerBound + 1));
							return 3 + i - lowerBound;
						}
					}
					this.Log("B列批量读取完成但未找到后四位。suffix=" + suffix);
					return -1;
				}
			}
			catch (Exception ex)
			{
				this.Log("B列批量读取失败，改用逐行兼容模式。error=" + this.DescribeException(ex));
			}
			for (int j = 3; j <= num; j++)
			{
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site79 == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site79 = CallSite<Func<CallSite, object, string>>.Create(Binder.Convert(CSharpBinderFlags.None, typeof(string), typeof(MainForm)));
				}
				Func<CallSite, object, string> target11 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site79.Target;
				CallSite __p__Site6 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site79;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7a == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7a = CallSite<Func<CallSite, MainForm, object, object>>.Create(Binder.InvokeMember(CSharpBinderFlags.InvokeSimpleName, "NormalizeSuffix", null, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null)
					}));
				}
				Func<CallSite, MainForm, object, object> target12 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7a.Target;
				CallSite __p__Site7a = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7a;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7b == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7b = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.None, "Value", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				Func<CallSite, object, object> target13 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7b.Target;
				CallSite __p__Site7b = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7b;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7c == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7c = CallSite<Func<CallSite, object, int, int, object>>.Create(Binder.GetIndex(CSharpBinderFlags.None, typeof(MainForm), new CSharpArgumentInfo[]
					{
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null),
						CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.UseCompileTimeType, null)
					}));
				}
				Func<CallSite, object, int, int, object> target14 = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7c.Target;
				CallSite __p__Site7c = MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7c;
				if (MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7d == null)
				{
					MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7d = CallSite<Func<CallSite, object, object>>.Create(Binder.GetMember(CSharpBinderFlags.ResultIndexed, "Cells", typeof(MainForm), new CSharpArgumentInfo[] { CSharpArgumentInfo.Create(CSharpArgumentInfoFlags.None, null) }));
				}
				string text = target11(__p__Site6, target12(__p__Site7a, this, target13(__p__Site7b, target14(__p__Site7c, MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7d.Target(MainForm._FindRowBySuffix_o__SiteContainer67.__p__Site7d, worksheet), j, this.suffixColumn))));
				if (text == suffix)
				{
					return j;
				}
			}
			return -1;
		}

		// Token: 0x06000037 RID: 55 RVA: 0x00006970 File Offset: 0x00004B70
		private string GetNextMissingField()
		{
			foreach (string text in this.fields)
			{
				if (!this.values.ContainsKey(text))
				{
					return text;
				}
			}
			return null;
		}

		// Token: 0x06000038 RID: 56 RVA: 0x000069AC File Offset: 0x00004BAC
		private List<string> GetMissingFields()
		{
			List<string> list = new List<string>();
			foreach (string text in this.fields)
			{
				if (!this.values.ContainsKey(text))
				{
					list.Add(text);
				}
			}
			return list;
		}

		// Token: 0x06000039 RID: 57 RVA: 0x000069EE File Offset: 0x00004BEE
		private bool IsComplete()
		{
			return this.GetMissingFields().Count == 0;
		}

		// Token: 0x0600003A RID: 58 RVA: 0x000069FE File Offset: 0x00004BFE
		private void ClearCurrent(string message)
		{
			this.pendingAutoWrite = false;
			this.values.Clear();
			this.UpdateUi();
			this.SetStatus(message);
		}

		// Token: 0x0600003B RID: 59 RVA: 0x00006A1F File Offset: 0x00004C1F
		private void ClearCurrentSilent()
		{
			this.pendingAutoWrite = false;
			this.values.Clear();
			this.UpdateUi();
		}

		// Token: 0x0600003C RID: 60 RVA: 0x00006A3C File Offset: 0x00004C3C
		private void UpdateUi()
		{
			foreach (string text in this.fields)
			{
				ListViewItem listViewItem = this.listView.Items[text];
				listViewItem.SubItems[1].Text = (this.values.ContainsKey(text) ? this.values[text] : "");
			}
			this.infoLabel.Text = string.Concat(new string[]
			{
				"下一项：",
				this.GetNextMissingField() ?? "全部完成",
				"    工作簿：",
				this.workbookName,
				"\n拖拽锁定路径：",
				string.IsNullOrEmpty(this.workbookPath) ? "未锁定，可按文件名匹配" : this.workbookPath
			});
		}

		// Token: 0x0600003D RID: 61 RVA: 0x00006B16 File Offset: 0x00004D16
		private void SetStatus(string message)
		{
			this.statusLabel.Text = message;
			this.Log("状态：" + message);
		}

		// Token: 0x0600003E RID: 62 RVA: 0x00006B38 File Offset: 0x00004D38
		private void CopyDiagnosticLog()
		{
			try
			{
				if (!File.Exists(this.logPath))
				{
					Clipboard.SetText("暂无排查日志。");
					this.SetStatus("暂无排查日志可复制。");
				}
				else
				{
					string text = File.ReadAllText(this.logPath);
					Clipboard.SetText((text.Length == 0) ? "暂无排查日志。" : text);
					this.SetStatus("排查日志已复制到剪贴板，可以直接粘贴发给我。");
				}
			}
			catch (Exception ex)
			{
				this.ShowAlert("复制排查日志失败", ex.Message);
			}
		}

		// Token: 0x0600003F RID: 63 RVA: 0x00006BBC File Offset: 0x00004DBC
		private void Log(string message)
		{
			try
			{
				if (!string.IsNullOrEmpty(this.logPath))
				{
					FileInfo fileInfo = new FileInfo(this.logPath);
					if (fileInfo.Exists && fileInfo.Length > 1048576L)
					{
						File.WriteAllText(this.logPath, "");
					}
					string text = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " | " + message + Environment.NewLine;
					File.AppendAllText(this.logPath, text);
				}
			}
			catch
			{
			}
		}

		// Token: 0x06000040 RID: 64 RVA: 0x00006C50 File Offset: 0x00004E50
		private string DescribeException(Exception ex)
		{
			if (ex == null)
			{
				return "未知错误";
			}
			int num = 0;
			try
			{
				num = Marshal.GetHRForException(ex);
			}
			catch
			{
			}
			return string.Concat(new string[]
			{
				ex.GetType().Name,
				" HRESULT=0x",
				num.ToString("X8"),
				" message=",
				ex.Message
			});
		}

		// Token: 0x06000041 RID: 65 RVA: 0x00006CC8 File Offset: 0x00004EC8
		private static bool IsCaseNo(string text)
		{
			return Regex.IsMatch(text, "^LA\\d{18}$", RegexOptions.IgnoreCase);
		}

		// Token: 0x06000042 RID: 66 RVA: 0x00006CD6 File Offset: 0x00004ED6
		private static bool IsAssistantBlock(string text)
		{
			return !string.IsNullOrEmpty(text) && text.IndexOf("CLAIM_ASSISTANT_V1", StringComparison.OrdinalIgnoreCase) >= 0;
		}

		// Token: 0x06000043 RID: 67 RVA: 0x00006CF4 File Offset: 0x00004EF4
		private static string NormalizeBlockForCompare(string text)
		{
			if (text == null)
			{
				return "";
			}
			return Regex.Replace(text.Replace('\u3000', ' '), "\\s+", "").Trim();
		}

		// Token: 0x06000044 RID: 68 RVA: 0x00006D20 File Offset: 0x00004F20
		private static bool IsPersonName(string text)
		{
			return Regex.IsMatch(text, "^[\\u4e00-\\u9fa5]{2,4}$");
		}

		// Token: 0x06000045 RID: 69 RVA: 0x00006D30 File Offset: 0x00004F30
		private static bool IsHospitalName(string text)
		{
			return MainForm.CountTextChars(text) > 4 && MainForm.ContainsAny(text, new string[] { "院", "卫", "疾", "妇" });
		}

		// Token: 0x06000046 RID: 70 RVA: 0x00006D76 File Offset: 0x00004F76
		private static int CountTextChars(string text)
		{
			if (text != null)
			{
				return text.Trim().Length;
			}
			return 0;
		}

		// Token: 0x06000047 RID: 71 RVA: 0x00006D88 File Offset: 0x00004F88
		private static bool ContainsAny(string text, string[] tokens)
		{
			foreach (string text2 in tokens)
			{
				if (text.Contains(text2))
				{
					return true;
				}
			}
			return false;
		}

		// Token: 0x06000048 RID: 72 RVA: 0x00006DB9 File Offset: 0x00004FB9
		private void ShowAlert(string title, string message)
		{
			if (this.inboxMode)
			{
				// 147：收件模式没人看着，弹窗会把程序卡死（12-09 11:41 收件线写不进台账就停了）；只记日志
				this.Log("收件模式不弹窗：" + title + "：" + message);
				return;
			}
			this.FlashTaskbar();
			base.TopMost = true;
			base.Activate();
			MessageBox.Show(this, message, title, MessageBoxButtons.OK, MessageBoxIcon.Exclamation);
			base.TopMost = false;
		}

		// Token: 0x06000049 RID: 73 RVA: 0x00006DE4 File Offset: 0x00004FE4
		private void FlashTaskbar()
		{
			MainForm.FLASHWINFO flashwinfo = default(MainForm.FLASHWINFO);
			flashwinfo.cbSize = Convert.ToUInt32(Marshal.SizeOf(typeof(MainForm.FLASHWINFO)));
			flashwinfo.hwnd = base.Handle;
			flashwinfo.dwFlags = 15U;
			flashwinfo.uCount = 8U;
			flashwinfo.dwTimeout = 0U;
			MainForm.FlashWindowEx(ref flashwinfo);
		}

		// Token: 0x0600004A RID: 74 RVA: 0x00006E42 File Offset: 0x00005042
		private static string Clean(object value)
		{
			if (value == null)
			{
				return "";
			}
			return Regex.Replace(Convert.ToString(value).Replace('\u3000', ' '), "\\s+", "").Trim();
		}

		// Token: 0x0600004B RID: 75 RVA: 0x00006E74 File Offset: 0x00005074
		private static string NormalizeSuffix(object value)
		{
			string text = MainForm.Clean(value);
			if (Regex.IsMatch(text, "^\\d+\\.0$"))
			{
				text = text.Substring(0, text.Length - 2);
			}
			if (Regex.IsMatch(text, "^\\d+$") && text.Length < 4)
			{
				text = text.PadLeft(4, '0');
			}
			return text;
		}

		// Token: 0x04000001 RID: 1
		private const int WM_CLIPBOARDUPDATE = 797;

		// Token: 0x04000002 RID: 2
		private const uint FLASHW_ALL = 3U;

		// Token: 0x04000003 RID: 3
		private const uint FLASHW_TIMERNOFG = 12U;

		// Token: 0x04000004 RID: 4
		private readonly global::System.Windows.Forms.Timer fallbackTimer = new global::System.Windows.Forms.Timer();

		// Token: 0x04000005 RID: 5
		private readonly Label statusLabel = new Label();

		// Token: 0x04000006 RID: 6
		private readonly Label infoLabel = new Label();

		// Token: 0x04000007 RID: 7
		private readonly CheckBox pauseCheckBox = new CheckBox();

		// Token: 0x04000008 RID: 8
		private readonly ListView listView = new ListView();

		// Token: 0x04000009 RID: 9
		private readonly Button clearButton = new Button();

		// Token: 0x0400000A RID: 10
		private readonly Button resetButton = new Button();

		// Token: 0x0400000B RID: 11
		private readonly Button manualWriteButton = new Button();

		// Token: 0x0400000C RID: 12
		private readonly Button copyLogButton = new Button();

		// Token: 0x0400000D RID: 13
		private readonly Button reconnectButton = new Button();

		// Token: 0x0400000E RID: 14
		private readonly string[] fields = new string[] { "立案号", "出险人", "出险地点", "理赔类型", "案件类型", "投保人", "业务员" };

		// Token: 0x0400000F RID: 15
		private readonly Dictionary<string, string> values = new Dictionary<string, string>();

		// Token: 0x04000010 RID: 16
		private readonly Dictionary<string, int> columnMap = new Dictionary<string, int>
		{
			{ "立案号", 1 },
			{ "出险人", 5 },
			{ "出险地点", 7 },
			{ "案件类型", 10 },
			{ "理赔类型", 11 },
			{ "投保人", 6 },
			{ "业务员", 12 }
		};

		// Token: 0x04000011 RID: 17
		private string lastClipboard = "";

		private string inboxDir = "";

		private DateTime lastInboxScan = DateTime.MinValue;

		private bool inboxMode;

		private string inboxDoneFile;

		private string inboxSourceFile;

		private DateTime inboxPauseUntil = DateTime.MinValue;

		private DateTime pendingSince = DateTime.MinValue;

		private DateTime lastHeartbeat = DateTime.MinValue;

		// Token: 0x04000012 RID: 18
		private string workbookName = "新系统理赔登记.xlsx";

		// Token: 0x04000013 RID: 19
		private string workbookPath = "";

		// Token: 0x04000014 RID: 20
		private string sheetName = "立案台账";

		// Token: 0x04000015 RID: 21
		private int suffixColumn = 2;

		// Token: 0x04000016 RID: 22
		private int pollInterval = 80;

		// Token: 0x04000017 RID: 23
		private bool isProcessingClipboard;

		// Token: 0x04000018 RID: 24
		private string lastWriteWarning = "";

		// Token: 0x04000019 RID: 25
		private string logPath = "";

		// Token: 0x0400001A RID: 26
		private string signaturePath = "";

		// Token: 0x0400001B RID: 27
		private string lastSuccessfulWriteSignature = "";

		// Token: 0x0400001C RID: 28
		private object lockedWorkbookObject;

		// Token: 0x0400001D RID: 29
		private bool autoOpenAttemptedForCurrentWrite;

		// Token: 0x0400001E RID: 30
		private bool isWriting;

		// Token: 0x0400001F RID: 31
		private bool pendingAutoWrite;

		// Token: 0x04000020 RID: 32
		private DateTime nextPendingWriteAt = DateTime.MinValue;

		// Token: 0x04000021 RID: 33
		private readonly string[] spreadsheetProgIds = new string[] { "Excel.Application", "Ket.Application", "ET.Application", "WPS.Application" };

		// Token: 0x02000006 RID: 6
		// (Invoke) Token: 0x06000053 RID: 83
		private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

		// Token: 0x02000007 RID: 7
		private struct FLASHWINFO
		{
			// Token: 0x04000022 RID: 34
			public uint cbSize;

			// Token: 0x04000023 RID: 35
			public IntPtr hwnd;

			// Token: 0x04000024 RID: 36
			public uint dwFlags;

			// Token: 0x04000025 RID: 37
			public uint uCount;

			// Token: 0x04000026 RID: 38
			public uint dwTimeout;
		}

		// Token: 0x02000008 RID: 8
		[CompilerGenerated]
		private static class _WriteToExcelOnce_o__SiteContainer8
		{
			// Token: 0x04000027 RID: 39
			public static CallSite<Func<CallSite, object, bool>> __p__Site9;

			// Token: 0x04000028 RID: 40
			public static CallSite<Func<CallSite, object, object, object>> __p__Sitea;

			// Token: 0x04000029 RID: 41
			public static CallSite<Func<CallSite, object, string, object>> __p__Siteb;

			// Token: 0x0400002A RID: 42
			public static CallSite<Func<CallSite, object, object>> __p__Sitec;

			// Token: 0x0400002B RID: 43
			public static CallSite<Func<CallSite, object, int>> __p__Sited;

			// Token: 0x0400002C RID: 44
			public static CallSite<Func<CallSite, MainForm, object, string, object>> __p__Sitee;

			// Token: 0x0400002D RID: 45
			public static CallSite<Func<CallSite, object, string, object>> __p__Sitef;

			// Token: 0x0400002E RID: 46
			public static CallSite<Func<CallSite, object, int, int, object>> __p__Site10;

			// Token: 0x0400002F RID: 47
			public static CallSite<Func<CallSite, object, object>> __p__Site11;

			// Token: 0x04000030 RID: 48
			public static CallSite<Func<CallSite, object, bool>> __p__Site12;

			// Token: 0x04000031 RID: 49
			public static CallSite<Func<CallSite, object, object>> __p__Site13;

			// Token: 0x04000032 RID: 50
			public static CallSite<Func<CallSite, MainForm, object, int, object>> __p__Site14;

			// Token: 0x04000033 RID: 51
			public static CallSite<Func<CallSite, object, bool>> __p__Site15;

			// Token: 0x04000034 RID: 52
			public static CallSite<Func<CallSite, object, object>> __p__Site16;

			// Token: 0x04000035 RID: 53
			public static CallSite<MainForm._WriteToExcelOnce_o__SiteContainer8.__q__SiteDelegate17> __p__Site18;

			// Token: 0x04000036 RID: 54
			public static CallSite<Action<CallSite, MainForm, object>> __p__Site19;

			// Token: 0x02000009 RID: 9
			// (Invoke) Token: 0x06000057 RID: 87
			public delegate object __q__SiteDelegate17(CallSite param0, MainForm param1, dynamic param2, out string param3);
		}

		// Token: 0x0200000A RID: 10
		[CompilerGenerated]
		private static class _RelockWorkbook_o__SiteContainer1a
		{
			// Token: 0x04000037 RID: 55
			public static CallSite<Func<CallSite, object, string>> __p__Site1b;

			// Token: 0x04000038 RID: 56
			public static CallSite<Func<CallSite, Type, object, object>> __p__Site1c;

			// Token: 0x04000039 RID: 57
			public static CallSite<Func<CallSite, object, object>> __p__Site1d;
		}

		// Token: 0x0200000B RID: 11
		[CompilerGenerated]
		private static class _ReconnectWorkbookNow_o__SiteContainer1e
		{
			// Token: 0x0400003A RID: 58
			public static CallSite<Func<CallSite, object, bool>> __p__Site1f;

			// Token: 0x0400003B RID: 59
			public static CallSite<Func<CallSite, object, object, object>> __p__Site20;

			// Token: 0x0400003C RID: 60
			public static CallSite<Action<CallSite, MainForm, object>> __p__Site21;
		}

		// Token: 0x0200000C RID: 12
		[CompilerGenerated]
		private static class _FindWorkbookAcrossApplications_o__SiteContainer22
		{
			// Token: 0x0400003D RID: 61
			public static CallSite<Func<CallSite, object, bool>> __p__Site23;

			// Token: 0x0400003E RID: 62
			public static CallSite<Func<CallSite, object, object, object>> __p__Site24;

			// Token: 0x0400003F RID: 63
			public static CallSite<Func<CallSite, object, object>> __p__Site25;

			// Token: 0x04000040 RID: 64
			public static CallSite<Func<CallSite, object, bool>> __p__Site26;

			// Token: 0x04000041 RID: 65
			public static CallSite<Func<CallSite, object, object, object>> __p__Site27;

			// Token: 0x04000042 RID: 66
			public static CallSite<Func<CallSite, object, bool>> __p__Site28;

			// Token: 0x04000043 RID: 67
			public static CallSite<Func<CallSite, object, object, object>> __p__Site29;
		}

		// Token: 0x0200000D RID: 13
		[CompilerGenerated]
		private static class _TryReconnectWorkbookInExistingApps_o__SiteContainer2a
		{
			// Token: 0x04000044 RID: 68
			public static CallSite<Func<CallSite, object, bool>> __p__Site2b;

			// Token: 0x04000045 RID: 69
			public static CallSite<Func<CallSite, object, object, object>> __p__Site2c;

			// Token: 0x04000046 RID: 70
			public static CallSite<Func<CallSite, object, bool>> __p__Site2d;

			// Token: 0x04000047 RID: 71
			public static CallSite<Func<CallSite, object, object, object>> __p__Site2e;

			// Token: 0x04000048 RID: 72
			public static CallSite<Func<CallSite, object, bool>> __p__Site2f;

			// Token: 0x04000049 RID: 73
			public static CallSite<Func<CallSite, object, object, object>> __p__Site30;

			// Token: 0x0400004A RID: 74
			public static CallSite<Func<CallSite, MainForm, object, string, object>> __p__Site31;

			// Token: 0x0400004B RID: 75
			public static CallSite<Func<CallSite, object, object>> __p__Site32;

			// Token: 0x0400004C RID: 76
			public static CallSite<Func<CallSite, object, bool>> __p__Site33;

			// Token: 0x0400004D RID: 77
			public static CallSite<Func<CallSite, object, object, object>> __p__Site34;
		}

		// Token: 0x0200000E RID: 14
		[CompilerGenerated]
		private static class _TryGetCachedWorkbook_o__SiteContainer35
		{
			// Token: 0x0400004E RID: 78
			public static CallSite<Func<CallSite, object, bool>> __p__Site36;

			// Token: 0x0400004F RID: 79
			public static CallSite<Func<CallSite, object, object>> __p__Site37;

			// Token: 0x04000050 RID: 80
			public static CallSite<Func<CallSite, MainForm, object, string, object>> __p__Site38;

			// Token: 0x04000051 RID: 81
			public static CallSite<Func<CallSite, object, string>> __p__Site39;

			// Token: 0x04000052 RID: 82
			public static CallSite<Func<CallSite, Type, object, object>> __p__Site3a;

			// Token: 0x04000053 RID: 83
			public static CallSite<Func<CallSite, object, object>> __p__Site3b;

			// Token: 0x04000054 RID: 84
			public static CallSite<Func<CallSite, object, string>> __p__Site3c;

			// Token: 0x04000055 RID: 85
			public static CallSite<Func<CallSite, Type, object, object>> __p__Site3d;

			// Token: 0x04000056 RID: 86
			public static CallSite<Func<CallSite, object, object>> __p__Site3e;
		}

		// Token: 0x0200000F RID: 15
		[CompilerGenerated]
		private static class _TryOpenWorkbookInExistingApp_o__SiteContainer3f
		{
			// Token: 0x04000057 RID: 87
			public static CallSite<Func<CallSite, object, string, object>> __p__Site40;

			// Token: 0x04000058 RID: 88
			public static CallSite<Func<CallSite, object, object>> __p__Site41;

			// Token: 0x04000059 RID: 89
			public static CallSite<Func<CallSite, object, bool>> __p__Site42;

			// Token: 0x0400005A RID: 90
			public static CallSite<Func<CallSite, object, object>> __p__Site43;

			// Token: 0x0400005B RID: 91
			public static CallSite<Func<CallSite, MainForm, object, string, object>> __p__Site44;
		}

		// Token: 0x02000010 RID: 16
		[CompilerGenerated]
		private static class _FindWorkbook_o__SiteContainer45
		{
			// Token: 0x0400005C RID: 92
			public static CallSite<Func<CallSite, object, IEnumerable>> __p__Site46;

			// Token: 0x0400005D RID: 93
			public static CallSite<Func<CallSite, object, object>> __p__Site47;

			// Token: 0x0400005E RID: 94
			public static CallSite<Func<CallSite, object, string>> __p__Site48;

			// Token: 0x0400005F RID: 95
			public static CallSite<Func<CallSite, Type, object, object>> __p__Site49;

			// Token: 0x04000060 RID: 96
			public static CallSite<Func<CallSite, object, object>> __p__Site4a;

			// Token: 0x04000061 RID: 97
			public static CallSite<Func<CallSite, object, string>> __p__Site4b;

			// Token: 0x04000062 RID: 98
			public static CallSite<Func<CallSite, Type, object, object>> __p__Site4c;

			// Token: 0x04000063 RID: 99
			public static CallSite<Func<CallSite, object, object>> __p__Site4d;

			// Token: 0x04000064 RID: 100
			public static CallSite<Func<CallSite, object, bool>> __p__Site4e;

			// Token: 0x04000065 RID: 101
			public static CallSite<Func<CallSite, object, object, object>> __p__Site4f;

			// Token: 0x04000066 RID: 102
			public static CallSite<Func<CallSite, object, bool>> __p__Site50;

			// Token: 0x04000067 RID: 103
			public static CallSite<Func<CallSite, object, object, object>> __p__Site51;

			// Token: 0x04000068 RID: 104
			public static CallSite<Func<CallSite, MainForm, object, string, object>> __p__Site52;

			// Token: 0x04000069 RID: 105
			public static CallSite<Func<CallSite, object, bool>> __p__Site53;

			// Token: 0x0400006A RID: 106
			public static CallSite<Func<CallSite, object, object, object>> __p__Site54;
		}

		// Token: 0x02000012 RID: 18
		[CompilerGenerated]
		private static class _WorkbookHasSheet_o__SiteContainer58
		{
			// Token: 0x0400006F RID: 111
			public static CallSite<Func<CallSite, object, IEnumerable>> __p__Site59;

			// Token: 0x04000070 RID: 112
			public static CallSite<Func<CallSite, object, object>> __p__Site5a;

			// Token: 0x04000071 RID: 113
			public static CallSite<Func<CallSite, object, string>> __p__Site5b;

			// Token: 0x04000072 RID: 114
			public static CallSite<Func<CallSite, Type, object, object>> __p__Site5c;

			// Token: 0x04000073 RID: 115
			public static CallSite<Func<CallSite, object, object>> __p__Site5d;
		}

		// Token: 0x02000013 RID: 19
		[CompilerGenerated]
		private static class _VerifyWrittenValues_o__SiteContainer5e
		{
			// Token: 0x04000074 RID: 116
			public static CallSite<Func<CallSite, object, string>> __p__Site5f;

			// Token: 0x04000075 RID: 117
			public static CallSite<Func<CallSite, MainForm, object, object>> __p__Site60;

			// Token: 0x04000076 RID: 118
			public static CallSite<Func<CallSite, Type, object, object>> __p__Site61;

			// Token: 0x04000077 RID: 119
			public static CallSite<Func<CallSite, object, object>> __p__Site62;

			// Token: 0x04000078 RID: 120
			public static CallSite<Func<CallSite, object, int, int, object>> __p__Site63;

			// Token: 0x04000079 RID: 121
			public static CallSite<Func<CallSite, object, object>> __p__Site64;
		}

		// Token: 0x02000014 RID: 20
		[CompilerGenerated]
		private static class _TrySaveWorkbook_o__SiteContainer65
		{
			// Token: 0x0400007A RID: 122
			public static CallSite<Action<CallSite, object>> __p__Site66;
		}

		// Token: 0x02000015 RID: 21
		[CompilerGenerated]
		private static class _FindRowBySuffix_o__SiteContainer67
		{
			// Token: 0x0400007B RID: 123
			public static CallSite<Func<CallSite, object, int>> __p__Site68;

			// Token: 0x0400007C RID: 124
			public static CallSite<Func<CallSite, Type, object, object>> __p__Site69;

			// Token: 0x0400007D RID: 125
			public static CallSite<Func<CallSite, object, object>> __p__Site6a;

			// Token: 0x0400007E RID: 126
			public static CallSite<Func<CallSite, object, object>> __p__Site6b;

			// Token: 0x0400007F RID: 127
			public static CallSite<Func<CallSite, object, int>> __p__Site6c;

			// Token: 0x04000080 RID: 128
			public static CallSite<Func<CallSite, Type, object, object>> __p__Site6d;

			// Token: 0x04000081 RID: 129
			public static CallSite<Func<CallSite, object, object>> __p__Site6e;

			// Token: 0x04000082 RID: 130
			public static CallSite<Func<CallSite, object, object>> __p__Site6f;

			// Token: 0x04000083 RID: 131
			public static CallSite<Func<CallSite, object, object>> __p__Site70;

			// Token: 0x04000084 RID: 132
			public static CallSite<Func<CallSite, object, int, int, object>> __p__Site71;

			// Token: 0x04000085 RID: 133
			public static CallSite<Func<CallSite, object, object>> __p__Site72;

			// Token: 0x04000086 RID: 134
			public static CallSite<Func<CallSite, object, int, int, object>> __p__Site73;

			// Token: 0x04000087 RID: 135
			public static CallSite<Func<CallSite, object, object>> __p__Site74;

			// Token: 0x04000088 RID: 136
			public static CallSite<Func<CallSite, object, object, object, object>> __p__Site75;

			// Token: 0x04000089 RID: 137
			public static CallSite<Func<CallSite, object, object>> __p__Site76;

			// Token: 0x0400008A RID: 138
			public static CallSite<Func<CallSite, object, object>> __p__Site77;

			// Token: 0x0400008B RID: 139
			public static CallSite<Func<CallSite, object, object>> __p__Site78;

			// Token: 0x0400008C RID: 140
			public static CallSite<Func<CallSite, object, string>> __p__Site79;

			// Token: 0x0400008D RID: 141
			public static CallSite<Func<CallSite, MainForm, object, object>> __p__Site7a;

			// Token: 0x0400008E RID: 142
			public static CallSite<Func<CallSite, object, object>> __p__Site7b;

			// Token: 0x0400008F RID: 143
			public static CallSite<Func<CallSite, object, int, int, object>> __p__Site7c;

			// Token: 0x04000090 RID: 144
			public static CallSite<Func<CallSite, object, object>> __p__Site7d;
		}
	}
}
