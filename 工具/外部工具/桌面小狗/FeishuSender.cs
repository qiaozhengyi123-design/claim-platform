using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows;

/// <summary>
/// 把剪贴板里的内容贴到飞书某个人（或群）的输入框里，不发送。
/// 飞书是 Electron 应用，UI 自动化读不到内容，只能靠键盘：
/// 切到前台 → Ctrl+K → 打姓名 → ↓ 选中第一条 → 回车打开会话 → Ctrl+V 粘贴。
/// </summary>
public static class FeishuSender
{
	private const byte VkCtrl = 0x11;
	private const byte VkK = 0x4B;
	private const byte VkV = 0x56;
	private const byte VkDown = 0x28;
	private const byte VkReturn = 0x0D;
	private const byte VkEscape = 0x1B;
	private const byte VkShift = 0x10;
	private const byte VkA = 0x41;
	private const byte VkDelete = 0x2E;

	private const byte ScCtrl = 0x1D;
	private const byte ScK = 0x25;
	private const byte ScV = 0x2F;
	private const byte ScDown = 0x50;
	private const byte ScReturn = 0x1C;
	private const byte ScShift = 0x2A;
	private const byte ScA = 0x1E;
	private const byte ScDelete = 0x53;

	private const int SwShow = 5;
	private const int SwRestore = 9;
	private const uint KeyEventUnicode = 0x0004;
	private const uint KeyEventKeyUp = 0x0002;
	private const uint SwpNoSize = 0x0001;
	private const uint SwpNoMove = 0x0002;
	private const uint SwpNoActivate = 0x0010;
	private const uint MouseEventLeftDown = 0x0002;
	private const uint MouseEventLeftUp = 0x0004;

	/// <summary>把剪贴板内容贴进飞书对应的人，返回给界面卡片的一句话状态。</summary>
	public static string Send(string person, string text)
	{
		return Run(person, text, true);
	}

	/// <summary>只走到“打开会话”为止，不碰剪贴板、不往输入框里打字（自检用）。</summary>
	public static string Navigate(string person)
	{
		return Run(person, null, false);
	}

	private static string Run(string person, string text, bool paste)
	{
		Log("=== 开始 person=" + person + " paste=" + paste);
		IntPtr hwnd = FindWindow();
		if (hwnd == IntPtr.Zero)
		{
			Log("没找到飞书窗口");
			return "已复制 · 没找到飞书窗口（飞书没开？）";
		}
		Log("飞书窗口 0x" + hwnd.ToInt64().ToString("X"));
		if (!BringToFront(hwnd))
		{
			Log("切前台失败");
			return "已复制 · 飞书没切到前台，没动它";
		}
		Thread.Sleep(120);   // 从托盘/最小化恢复时等它画一帧

		// 搜索框一打开整窗会压暗。先量亮度，打不开搜索就绝不往里打字，
		// 否则这些按键会落进正在编辑的输入框，回车还可能把草稿发出去。
		// 这里全程用「轮询到状态出现就走」代替固定等待，正常一两百毫秒就能继续。
		bool searchOpen = false;
		double dimmed = -1;
		for (int attempt = 0; attempt < 2 && !searchOpen; attempt++)
		{
			double plain = Brightness(hwnd);
			if (!PressCtrl(hwnd, VkK, ScK))
			{
				return "已复制 · 飞书没接住 Ctrl+K";
			}
			searchOpen = WaitUntil(delegate
			{
				if (GetForegroundWindow() != hwnd)
				{
					return false;
				}
				double value = Brightness(hwnd);
				if (plain <= 0 || value <= 0)
				{
					dimmed = value;
					return true;   // 量不到亮度时没法判断，只能当作已打开
				}
				dimmed = value;
				return value <= plain - 8.0;
			}, 1200);
		}
		if (!searchOpen || GetForegroundWindow() != hwnd)
		{
			Tap(hwnd, VkEscape, 0x01);
			return searchOpen ? "已复制 · 切到飞书后焦点被抢走了" : "已复制 · 飞书搜索没打开，已停手（没碰输入框）";
		}

		// 记一下「搜索结果区」刚打开时是空的，用来等结果真正出来
		byte[] resultsEmpty = Sample(hwnd, 0.12, 0.32, 0.88, 0.88);

		// 刚切过来的第一次按键容易被吞掉、或者浮层还没把焦点给搜索框，
		// 这时敲的字会落到后面的聊天列表上，回车就会打开列表第一个（常见是最近那个聊天）。
		// 所以先等浮层稳一下，再打字，并且确认字真的进了搜索框；没进就重来一次。
		bool typed = false;
		for (int attempt = 0; attempt < 2 && !typed; attempt++)
		{
			if (attempt > 0)
			{
				Log("搜索框没接住输入，重试一次");
				Tap(hwnd, VkEscape, 0x01);
				Thread.Sleep(200);
				if (!PressCtrl(hwnd, VkK, ScK))
				{
					return "已复制 · 飞书没接住 Ctrl+K";
				}
				Thread.Sleep(400);
				resultsEmpty = Sample(hwnd, 0.12, 0.32, 0.88, 0.88);
			}
			else
			{
				Thread.Sleep(250);   // 等浮层把焦点交给搜索框
			}

			// 再点一下搜索框，确保焦点真的在这儿（激活后的第一次按键经常被吞）
			ClickAt(hwnd, 0.50, 0.175);

			// 飞书搜索框会记住上次搜的内容，先全选删掉，否则新名字会接在后面
			// （出现过「戚争艳车四通车四通」这种，搜出来就不对了）
			PressCtrl(hwnd, VkA, ScA);
			Thread.Sleep(60);
			Tap(hwnd, VkDelete, ScDelete);
			Thread.Sleep(100);

			byte[] boxBefore = Sample(hwnd, 0.10, 0.09, 0.90, 0.21);
			TypeText(person);
			typed = WaitUntil(delegate
			{
				double diff = MeanDiff(boxBefore, Sample(hwnd, 0.10, 0.09, 0.90, 0.21));
				return diff >= 0 && diff > 1.5;
			}, 900);
			Log("第 " + (attempt + 1) + " 次输入姓名 已键入=" + typed);
		}
		if (!typed)
		{
			Tap(hwnd, VkEscape, 0x01);
			return "已复制 · 飞书搜索框没接住输入，没粘贴（再双击一次）";
		}

		// 等结果渲染出来（结果区变了），不再死等 1.8 秒
		WaitUntil(delegate
		{
			if (GetForegroundWindow() != hwnd)
			{
				return true;
			}
			double diff = MeanDiff(resultsEmpty, Sample(hwnd, 0.12, 0.32, 0.88, 0.88));
			return diff >= 0 && diff > 2.0;
		}, 1600);

		if (GetForegroundWindow() != hwnd)
		{
			Tap(hwnd, VkEscape, 0x01);
			return "已复制 · 输入姓名后焦点跑了";
		}

		// ↓ 选中第一条（本人）+ 回车开会话；没开成再补一次回车
		bool opened = false;
		for (int attempt = 0; attempt < 2 && !opened; attempt++)
		{
			if (attempt == 0)
			{
				Tap(hwnd, VkDown, ScDown);
			}
			if (!Tap(hwnd, VkReturn, ScReturn))
			{
				Tap(hwnd, VkEscape, 0x01);
				return "已复制 · 飞书没能打开会话";
			}
			opened = WaitUntil(delegate
			{
				if (GetForegroundWindow() != hwnd)
				{
					return true;
				}
				double now = Brightness(hwnd);
				// 搜索浮层关掉 = 亮度回到打开前
				return dimmed <= 0 || now <= 0 || now >= dimmed + 8.0;
			}, 1200);
			if (!opened)
			{
				Thread.Sleep(400);
			}
		}
		if (!opened)
		{
			Tap(hwnd, VkEscape, 0x01);
			return paste ? "已复制 · 飞书没打开会话（还停在搜索），没粘贴" : "自检 · 飞书没打开会话（还停在搜索）";
		}
		if (GetForegroundWindow() != hwnd)
		{
			return "已复制 · 打开会话后焦点跑了";
		}

		// 说明：这里不再用「会话区有没有变」来拦截。
		// 你经常本来就在这个人的聊天里，画面根本不变化；以前这么拦会误判成「没打开会话」。
		if (!paste)
		{
			return "自检通过 · 已切到飞书并定位到「" + person + "」（没有粘贴）";
		}

		// 粘贴前再确认剪贴板还是这条文本，避免被别的程序改掉
		try
		{
			if (!Clipboard.ContainsText() || Clipboard.GetText() != text)
			{
				Clipboard.SetText(text);
			}
		}
		catch (COMException)
		{
			// 剪贴板被别的程序占着时不强行改写，继续贴当前内容
		}

		// 会话刚打开时焦点不一定在输入框上，Ctrl+V 可能落空。
		// 先点一下输入框，贴完再看输入框区域有没有变化；没变就再点再贴一次。
		byte[] inputBefore = Sample(hwnd, 0.56, 0.70, 0.95, 0.88);
		Log("准备粘贴，输入框基准采样 " + (inputBefore == null ? "空" : inputBefore.Length.ToString()));
		bool pasted = false;
		for (int attempt = 0; attempt < 2 && !pasted; attempt++)
		{
			ClickInput(hwnd);
			if (!PressCtrl(hwnd, VkV, ScV))
			{
				Log("Ctrl+V 没发出去");
				return "已复制 · 飞书里 Ctrl+V 没成功";
			}
			double diff = -1;
			pasted = WaitUntil(delegate
			{
				diff = MeanDiff(inputBefore, Sample(hwnd, 0.56, 0.70, 0.95, 0.88));
				return diff >= 0 && diff > 1.0;
			}, 700);
			Log("第 " + (attempt + 1) + " 次粘贴 输入框差异=" + diff.ToString("F2") + " 结果=" + pasted);
		}
		if (!pasted)
		{
			SaveShot(hwnd, "粘贴失败.png");
			return "已复制 · 飞书会话打开了，但内容没贴进去，请手动 Ctrl+V";
		}

		// 贴完补一个换行（Shift+Enter，飞书里是换行不是发送），
		// 这样光标在下一行，同一条消息里可以接着写第二段。
		PressShiftEnter(hwnd);
		Log("已补换行");

		SaveShot(hwnd, "粘贴成功.png");
		return "已贴到飞书 · 发给「" + person + "」，核对后按回车";
	}

	private static string LogPath()
	{
		string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "桌面小狗");
		try
		{
			Directory.CreateDirectory(dir);
		}
		catch (IOException)
		{
		}
		return Path.Combine(dir, "飞书调试.txt");
	}

	private static void Log(string message)
	{
		try
		{
			File.AppendAllText(LogPath(), DateTime.Now.ToString("HH:mm:ss.fff") + " " + message + "\r\n", Encoding.UTF8);
		}
		catch (Exception)
		{
		}
	}

	/// <summary>给启动流程留痕，崩溃时能看出走到哪一步。</summary>
	public static void Trace(string message)
	{
		Log(message);
	}

	/// <summary>把飞书窗口整张存成 PNG，出问题时能回看当时到底是什么界面。</summary>
	private static void SaveShot(IntPtr hwnd, string name)
	{
		try
		{
			Rect rect;
			if (!GetWindowRect(hwnd, out rect))
			{
				return;
			}
			int width = rect.R - rect.L;
			int height = rect.B - rect.T;
			using (System.Drawing.Bitmap bitmap = new System.Drawing.Bitmap(width, height))
			using (System.Drawing.Graphics graphics = System.Drawing.Graphics.FromImage(bitmap))
			{
				graphics.CopyFromScreen(rect.L, rect.T, 0, 0, new System.Drawing.Size(width, height));
				bitmap.Save(Path.Combine(Path.GetDirectoryName(LogPath()), name), System.Drawing.Imaging.ImageFormat.Png);
			}
			Log("截图已存：" + name);
		}
		catch (Exception ex)
		{
			Log("截图失败：" + ex.Message);
		}
	}

	/// <summary>每 60 毫秒试一次，状态满足就立刻返回 true；超时返回 false。</summary>
	private static bool WaitUntil(Func<bool> condition, int timeoutMilliseconds)
	{
		DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMilliseconds);
		while (DateTime.UtcNow < deadline)
		{
			if (condition())
			{
				return true;
			}
			Thread.Sleep(60);
		}
		return condition();
	}

	/// <summary>
	/// 采样右侧会话区的灰度（每 16 像素取一个点），用来比对「会话到底换没换」。
	/// 只按亮度判断搜索框关没关不够：回车如果只是关掉搜索、没开会话，亮度也会恢复。
	/// </summary>
	private static byte[] SampleChat(IntPtr hwnd)
	{
		return Sample(hwnd, 0.45, 0.06, 0.97, 0.93);
	}

	/// <summary>按比例取窗口里一块区域的灰度采样（每 16 像素一个点），区域太小返回 null。</summary>
	private static byte[] Sample(IntPtr hwnd, double leftRatio, double topRatio, double rightRatio, double bottomRatio)
	{
		Rect rect;
		if (!GetWindowRect(hwnd, out rect))
		{
			return null;
		}
		int width = rect.R - rect.L;
		int height = rect.B - rect.T;
		if (width < 200 || height < 200)
		{
			return null;
		}
		try
		{
			using (System.Drawing.Bitmap bitmap = new System.Drawing.Bitmap(width, height))
			using (System.Drawing.Graphics graphics = System.Drawing.Graphics.FromImage(bitmap))
			{
				graphics.CopyFromScreen(rect.L, rect.T, 0, 0, new System.Drawing.Size(width, height));
				int left = (int)(width * leftRatio);
				int top = (int)(height * topRatio);
				int right = (int)(width * rightRatio);
				int bottom = (int)(height * bottomRatio);
				int stepsX = Math.Max(1, (right - left) / 16);
				int stepsY = Math.Max(1, (bottom - top) / 16);
				byte[] values = new byte[stepsX * stepsY];
				int index = 0;
				for (int iy = 0; iy < stepsY; iy++)
				{
					int y = top + iy * 16;
					for (int ix = 0; ix < stepsX; ix++)
					{
						int x = left + ix * 16;
						System.Drawing.Color pixel = bitmap.GetPixel(x, y);
						values[index++] = (byte)(0.299 * pixel.R + 0.587 * pixel.G + 0.114 * pixel.B);
					}
				}
				return values;
			}
		}
		catch (Exception)
		{
			return null;
		}
	}

	private static double MeanDiff(byte[] first, byte[] second)
	{
		if (first == null || second == null || first.Length == 0 || first.Length != second.Length)
		{
			return -1;
		}
		double sum = 0;
		for (int i = 0; i < first.Length; i++)
		{
			sum += Math.Abs(first[i] - second[i]);
		}
		return sum / first.Length;
	}

	/// <summary>窗口整窗平均亮度（0-255），用来判断飞书搜索框开没开；量不到返回 -1。</summary>
	private static double Brightness(IntPtr hwnd)
	{
		Rect rect;
		if (!GetWindowRect(hwnd, out rect))
		{
			return -1;
		}
		int width = rect.R - rect.L;
		int height = rect.B - rect.T;
		if (width < 50 || height < 50)
		{
			return -1;
		}
		try
		{
			using (System.Drawing.Bitmap bitmap = new System.Drawing.Bitmap(width, height))
			using (System.Drawing.Graphics graphics = System.Drawing.Graphics.FromImage(bitmap))
			{
				graphics.CopyFromScreen(rect.L, rect.T, 0, 0, new System.Drawing.Size(width, height));
				double sum = 0;
				int count = 0;
				for (int y = 20; y < height - 20; y += 24)
				{
					for (int x = 20; x < width - 20; x += 24)
					{
						System.Drawing.Color pixel = bitmap.GetPixel(x, y);
						sum += 0.299 * pixel.R + 0.587 * pixel.G + 0.114 * pixel.B;
						count++;
					}
				}
				return count == 0 ? -1 : sum / count;
			}
		}
		catch (Exception)
		{
			return -1;
		}
	}

	/// <summary>
	/// 找飞书主窗口。用「类名 + 标题里有“飞书”」来找，不依赖进程名：
	/// 进程枚举在某些受限环境里会漏掉主进程，标题匹配更稳。
	/// </summary>
	public static IntPtr FindWindow()
	{
		List<uint> pids = new List<uint>();
		try
		{
			foreach (Process process in Process.GetProcessesByName("Feishu"))
			{
				pids.Add((uint)process.Id);
			}
		}
		catch (InvalidOperationException)
		{
		}

		IntPtr best = IntPtr.Zero;
		int bestScore = 0;
		long bestArea = 0;
		EnumWindows(delegate(IntPtr hwnd, IntPtr state)
		{
			StringBuilder cls = new StringBuilder(256);
			GetClassNameW(hwnd, cls, 256);
			string className = cls.ToString();
			if (className != "Chrome_WidgetWin_1" && className != "Chrome_WidgetWin_0")
			{
				return true;
			}

			StringBuilder title = new StringBuilder(512);
			GetWindowTextW(hwnd, title, 512);
			string text = title.ToString();
			if (text.Length == 0)
			{
				return true;
			}

			int score = 0;
			if (text.IndexOf("飞书", StringComparison.Ordinal) >= 0
				|| text.IndexOf("Feishu", StringComparison.OrdinalIgnoreCase) >= 0
				|| text.IndexOf("Lark", StringComparison.OrdinalIgnoreCase) >= 0)
			{
				score = 2;
			}
			else if (pids.Count > 0)
			{
				uint pid;
				GetWindowThreadProcessId(hwnd, out pid);
				if (pids.Contains(pid))
				{
					score = 1;
				}
			}
			if (score == 0)
			{
				return true;
			}

			Rect rect;
			if (!GetWindowRect(hwnd, out rect))
			{
				return true;
			}
			long area = (long)(rect.R - rect.L) * (long)(rect.B - rect.T);
			if (score > bestScore || (score == bestScore && area > bestArea))
			{
				bestScore = score;
				bestArea = area;
				best = hwnd;
			}
			return true;
		}, IntPtr.Zero);
		return best;
	}

	/// <summary>切到前台。后台进程直接 SetForegroundWindow 会被系统拒绝，这里借前台线程的输入队列。</summary>
	public static bool BringToFront(IntPtr hwnd)
	{
		if (!IsWindowVisible(hwnd))
		{
			ShowWindow(hwnd, SwShow);
		}
		if (IsIconic(hwnd))
		{
			ShowWindow(hwnd, SwRestore);
		}
		SetWindowPos(hwnd, HwndTopmost, 0, 0, 0, 0, SwpNoSize | SwpNoMove | SwpNoActivate);
		SetWindowPos(hwnd, HwndNotTopmost, 0, 0, 0, 0, SwpNoSize | SwpNoMove | SwpNoActivate);

		IntPtr foreground = GetForegroundWindow();
		uint foregroundThread = GetWindowThreadProcessId(foreground, IntPtr.Zero);
		uint currentThread = GetCurrentThreadId();
		if (foregroundThread != currentThread)
		{
			AttachThreadInput(currentThread, foregroundThread, true);
			BringWindowToTop(hwnd);
			SetForegroundWindow(hwnd);
			AttachThreadInput(currentThread, foregroundThread, false);
		}
		else
		{
			SetForegroundWindow(hwnd);
		}

		for (int i = 0; i < 15; i++)
		{
			if (GetForegroundWindow() == hwnd)
			{
				return true;
			}
			Thread.Sleep(60);
		}
		return GetForegroundWindow() == hwnd;
	}

	private static bool PressCtrl(IntPtr hwnd, byte vk, byte scan)
	{
		if (GetForegroundWindow() != hwnd)
		{
			return false;
		}
		Key(VkCtrl, ScCtrl, false);
		Thread.Sleep(30);
		Tap(hwnd, vk, scan);
		Key(VkCtrl, ScCtrl, true);
		Thread.Sleep(60);
		return true;
	}

	private static bool Tap(IntPtr hwnd, byte vk, byte scan)
	{
		if (GetForegroundWindow() != hwnd)
		{
			return false;
		}
		Key(vk, scan, false);
		Thread.Sleep(30);
		Key(vk, scan, true);
		Thread.Sleep(60);
		return true;
	}

	/// <summary>Shift+Enter：飞书里是换行，不会把消息发出去。</summary>
	private static void PressShiftEnter(IntPtr hwnd)
	{
		if (GetForegroundWindow() != hwnd)
		{
			return;
		}
		Key(VkShift, ScShift, false);
		Thread.Sleep(30);
		Key(VkReturn, ScReturn, false);
		Thread.Sleep(30);
		Key(VkReturn, ScReturn, true);
		Thread.Sleep(30);
		Key(VkShift, ScShift, true);
		Thread.Sleep(80);
	}

	private static void Key(byte vk, byte scan, bool up)
	{
		Input[] inputs = new Input[1];
		inputs[0].type = 1;
		inputs[0].data.ki.wVk = vk;
		inputs[0].data.ki.wScan = scan;
		inputs[0].data.ki.dwFlags = up ? KeyEventKeyUp : 0U;
		SendInput(1, inputs, Marshal.SizeOf(typeof(Input)));
	}

	/// <summary>点一下会话底部的输入框，确保 Ctrl+V 落在输入框里。</summary>
	private static void ClickInput(IntPtr hwnd)
	{
		ClickAt(hwnd, 0.66, 0.83);
	}

	/// <summary>按窗口比例点一个位置（xRatio/yRatio 是 0~1）。</summary>
	private static void ClickAt(IntPtr hwnd, double xRatio, double yRatio)
	{
		Rect rect;
		if (!GetWindowRect(hwnd, out rect))
		{
			return;
		}
		int x = rect.L + (int)((rect.R - rect.L) * xRatio);
		int y = rect.T + (int)((rect.B - rect.T) * yRatio);
		Log("点击 (" + x + "," + y + ")");
		SetCursorPos(x, y);
		Thread.Sleep(40);
		mouse_event(MouseEventLeftDown, 0, 0, 0, UIntPtr.Zero);
		Thread.Sleep(30);
		mouse_event(MouseEventLeftUp, 0, 0, 0, UIntPtr.Zero);
		Thread.Sleep(250);   // Electron 处理焦点要一点时间，太快 Ctrl+V 会落空
	}

	private static void TypeText(string text)
	{
		int size = Marshal.SizeOf(typeof(Input));
		foreach (char ch in text)
		{
			Input[] inputs = new Input[2];
			inputs[0].type = 1;
			inputs[0].data.ki.wVk = 0;
			inputs[0].data.ki.wScan = ch;
			inputs[0].data.ki.dwFlags = KeyEventUnicode;
			inputs[1].type = 1;
			inputs[1].data.ki.wVk = 0;
			inputs[1].data.ki.wScan = ch;
			inputs[1].data.ki.dwFlags = KeyEventUnicode | KeyEventKeyUp;
			SendInput(2, inputs, size);
			Thread.Sleep(20);
		}
	}

	#region Win32

	private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr state);

	[StructLayout(LayoutKind.Sequential)]
	private struct Rect
	{
		public int L, T, R, B;
	}

	[StructLayout(LayoutKind.Sequential)]
	private struct MouseInput
	{
		public int dx, dy;
		public uint mouseData, dwFlags, time;
		public IntPtr extraInfo;
	}

	[StructLayout(LayoutKind.Sequential)]
	private struct KeyboardInput
	{
		public ushort wVk, wScan;
		public uint dwFlags, time;
		public IntPtr extraInfo;
	}

	[StructLayout(LayoutKind.Sequential)]
	private struct HardwareInput
	{
		public uint msg;
		public ushort paramL, paramH;
	}

	[StructLayout(LayoutKind.Explicit)]
	private struct InputUnion
	{
		[FieldOffset(0)] public MouseInput mi;
		[FieldOffset(0)] public KeyboardInput ki;
		[FieldOffset(0)] public HardwareInput hi;
	}

	[StructLayout(LayoutKind.Sequential)]
	private struct Input
	{
		public uint type;
		public InputUnion data;
	}

	private static readonly IntPtr HwndTopmost = new IntPtr(-1);
	private static readonly IntPtr HwndNotTopmost = new IntPtr(-2);

	[DllImport("user32.dll")]
	private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr state);

	[DllImport("user32.dll")]
	private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);

	[DllImport("user32.dll")]
	private static extern uint GetWindowThreadProcessId(IntPtr hwnd, IntPtr pid);

	[DllImport("kernel32.dll")]
	private static extern uint GetCurrentThreadId();

	[DllImport("user32.dll", CharSet = CharSet.Unicode)]
	private static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int count);

	[DllImport("user32.dll", CharSet = CharSet.Unicode)]
	private static extern int GetClassNameW(IntPtr hwnd, StringBuilder text, int count);

	[DllImport("user32.dll")]
	private static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);

	[DllImport("user32.dll")]
	private static extern bool IsWindowVisible(IntPtr hwnd);

	[DllImport("user32.dll")]
	private static extern bool IsIconic(IntPtr hwnd);

	[DllImport("user32.dll")]
	private static extern bool ShowWindow(IntPtr hwnd, int command);

	[DllImport("user32.dll")]
	private static extern bool SetForegroundWindow(IntPtr hwnd);

	[DllImport("user32.dll")]
	private static extern IntPtr GetForegroundWindow();

	[DllImport("user32.dll")]
	private static extern bool BringWindowToTop(IntPtr hwnd);

	[DllImport("user32.dll")]
	private static extern bool AttachThreadInput(uint attach, uint attachTo, bool doAttach);

	[DllImport("user32.dll")]
	private static extern IntPtr SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);

	[DllImport("user32.dll", SetLastError = true)]
	private static extern uint SendInput(uint count, Input[] inputs, int size);

	[DllImport("user32.dll")]
	private static extern bool SetCursorPos(int x, int y);

	[DllImport("user32.dll")]
	private static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);

	#endregion
}
