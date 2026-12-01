using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Forms;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

// Token: 0x02000002 RID: 2
public class Puppy : Window
{
	// Token: 0x06000001 RID: 1
	[DllImport("user32.dll")]
	private static extern IntPtr GetAncestor(IntPtr h, uint flags);

	// 把窗口重新提到最上层用
	[DllImport("user32.dll")]
	private static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);

	private static readonly IntPtr HwndTopmost = new IntPtr(-1);

	// Token: 0x06000002 RID: 2
	[DllImport("user32.dll")]
	private static extern bool SetForegroundWindow(IntPtr h);

	// Token: 0x06000003 RID: 3
	[DllImport("user32.dll")]
	private static extern bool SetCursorPos(int x, int y);

	// Token: 0x06000004 RID: 4
	[DllImport("user32.dll")]
	private static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);

	// Token: 0x06000005 RID: 5
	[DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
	private static extern int GetWindowLong(IntPtr h, int index);

	// Token: 0x06000006 RID: 6
	[DllImport("user32.dll", EntryPoint = "SetWindowLongW")]
	private static extern int SetWindowLong(IntPtr h, int index, int value);

	// Token: 0x06000007 RID: 7
	[DllImport("user32.dll")]
	private static extern bool GetCursorPos(out Puppy.CursorPoint point);

	// Token: 0x06000008 RID: 8 RVA: 0x00002050 File Offset: 0x00000250
	[STAThread]
	public static void Main(string[] args)
	{
		Puppy.flowTestMode = args.Length > 0 && args[0] == "--flow-test";
		bool flag = Puppy.flowTestMode || (args.Length > 0 && args[0] == "--self-test");
		FeishuSender.Trace("main start");

		bool flag2;
		using (new Mutex(true, flag ? "DesktopPuppyTest" : "DesktopPuppyWidget", out flag2))
		{
			FeishuSender.Trace("mutex " + flag2);
			if (flag2)
			{
				try
				{
					new global::System.Windows.Application().Run(new Puppy(flag));
				}
				catch (Exception ex)
				{
					if (flag)
					{
						Console.Error.WriteLine(ex);
						Environment.ExitCode = 1;
					}
					else
					{
						global::System.Windows.MessageBox.Show("小狗启动失败：" + ex.Message, "桌面小狗");
					}
				}
			}
		}
	}

	// Token: 0x06000009 RID: 9 RVA: 0x000023DC File Offset: 0x000005DC
	private Puppy(bool testing)
	{
		this.test = testing;
		base.Title = "桌面小狗";
		base.WindowStyle = WindowStyle.None;
		base.ResizeMode = ResizeMode.NoResize;
		base.AllowsTransparency = true;
		base.Background = global::System.Windows.Media.Brushes.Transparent;
		base.Topmost = true;
		base.ShowInTaskbar = false;
		base.ShowActivated = false;
		base.Focusable = false;
		// 2026-12-01 起换成像素小狗（PixelDog.cs）；peek 层留着但一直透明
		this.restBitmap = PixelDog.Frame("sit_a", Puppy.DogScale);
		this.peekBitmap = this.restBitmap;
		this.restPixels = PixelDog.Pixels("sit_a", Puppy.DogScale);
		this.peekPixels = new byte[this.restPixels.Length];
		base.Width = (double)this.restBitmap.PixelWidth;
		base.Height = base.Width * (double)this.restBitmap.PixelHeight / (double)this.restBitmap.PixelWidth;
		base.Left = SystemParameters.WorkArea.Right - base.Width - 36.0;
		base.Top = SystemParameters.WorkArea.Bottom - base.Height - 30.0;
		if (!this.test)
		{
			this.Restore();
		}
		this.resting.Source = this.restBitmap;
		this.peeking.Source = this.peekBitmap;
		this.peeking.Opacity = 0.0;
		RenderOptions.SetBitmapScalingMode(this.resting, BitmapScalingMode.NearestNeighbor);
		this.resting.RenderTransform = this.hop;
		this.animTimer.Tick += delegate(object param0, EventArgs param1)
		{
			this.StepAnim();
		};
		this.scene.Children.Add(this.resting);
		this.scene.Children.Add(this.peeking);
		DockPanel dockPanel = new DockPanel();
		DockPanel.SetDock(this.resultStatus, Dock.Top);
		dockPanel.Children.Add(this.resultStatus);
		dockPanel.Children.Add(new ScrollViewer
		{
			Content = this.resultText,
			VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
			HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
			Focusable = false
		});
		this.resultCard.Child = dockPanel;
		this.scene.Children.Add(this.resultCard);
		this.scene.RenderTransform = this.slide;
		this.viewport.Children.Add(this.scene);
		this.viewport.Children.Add(this.edgeTab);
		base.Content = this.viewport;
		base.ContextMenu = new global::System.Windows.Controls.ContextMenu();
		this.AddMenu("退出小狗", delegate
		{
			base.Close();
		});
		base.ContextMenu.Closed += delegate(object param0, RoutedEventArgs param1)
		{
			this.lastInside = DateTime.UtcNow;
		};
		base.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e)
		{
			if (e.ClickCount == 2)
			{
				this.PlayJump();
				this.TriggerNotify();
				e.Handled = true;
			}
			else
			{
				this.pressed = e.GetPosition(this);
				this.dragging = true;
			}
		};
		base.MouseMove += delegate(object sender, global::System.Windows.Input.MouseEventArgs e)
		{
			if (this.dragging && e.LeftButton == MouseButtonState.Pressed)
			{
				global::System.Windows.Point position = e.GetPosition(this);
				if (Math.Abs(position.X - this.pressed.X) + Math.Abs(position.Y - this.pressed.Y) >= 5.0)
				{
					this.dragging = false;
					this.moving = true;
					try
					{
						base.DragMove();
					}
					finally
					{
						this.moving = false;
						this.DockNearest();
						this.lastInside = DateTime.UtcNow;
					}
				}
			}
		};
		base.MouseLeftButtonUp += delegate(object param0, MouseButtonEventArgs param1)
		{
			this.dragging = false;
		};
		base.SourceInitialized += delegate(object param0, EventArgs param1)
		{
			HwndSource hwndSource = (HwndSource)PresentationSource.FromVisual(this);
			Puppy.SetWindowLong(hwndSource.Handle, -20, Puppy.GetWindowLong(hwndSource.Handle, -20) | 134217728);
			hwndSource.AddHook(new HwndSourceHook(this.HitTest));
		};
		this.hoverTimer.Tick += delegate(object param0, EventArgs param1)
		{
			if (!this.moving && !this.reading && !base.ContextMenu.IsOpen && Mouse.LeftButton != MouseButtonState.Pressed)
			{
				Puppy.CursorPoint cursorPoint;
				if (Puppy.GetCursorPos(out cursorPoint))
				{
					this.ApplyHover(base.PointFromScreen(new global::System.Windows.Point((double)cursorPoint.X, (double)cursorPoint.Y)), DateTime.UtcNow);
				}
			}
		};
		// 有些窗口（浏览器最大化、播放器等）会把小狗盖住，边条就点不到了。
		// 每隔 2 秒重新把自己提到最上层，保证一直露在最外面。
		this.topmostTimer.Tick += delegate(object param0, EventArgs param1)
		{
			IntPtr handle = new WindowInteropHelper(this).Handle;
			if (handle != IntPtr.Zero)
			{
				Puppy.SetWindowPos(handle, Puppy.HwndTopmost, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
			}
		};
		base.Closed += delegate(object param0, EventArgs param1)
		{
			this.hoverTimer.Stop();
			this.topmostTimer.Stop();
			if (this.readTimeout != null)
			{
				this.readTimeout.Stop();
			}
			this.readRevision++;
			if (!this.test)
			{
				this.Save();
			}
		};
		base.Loaded += delegate(object param0, RoutedEventArgs param1)
		{
			FeishuSender.Trace("loaded");
			this.DockNearest();
			FeishuSender.Trace("docked");
			if (Puppy.flowTestMode)
			{
				this.RunFlowTest();
			}
			else if (this.test)
			{
				this.RunTest();
			}
			else
			{
				this.hoverTimer.Start();
				this.topmostTimer.Start();
			}
		};
	}

	// Token: 0x0600000A RID: 10 RVA: 0x000029E4 File Offset: 0x00000BE4
	private static BitmapSource Load(string name)
	{
		BitmapImage bitmapImage = new BitmapImage();
		using (Stream manifestResourceStream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
		{
			bitmapImage.BeginInit();
			bitmapImage.CacheOption = BitmapCacheOption.OnLoad;
			bitmapImage.StreamSource = manifestResourceStream;
			bitmapImage.EndInit();
			bitmapImage.Freeze();
		}
		FormatConvertedBitmap formatConvertedBitmap = new FormatConvertedBitmap(bitmapImage, PixelFormats.Bgra32, null, 0.0);
		formatConvertedBitmap.Freeze();
		return formatConvertedBitmap;
	}

	// Token: 0x0600000B RID: 11 RVA: 0x00002A74 File Offset: 0x00000C74
	private static byte[] Pixels(BitmapSource image)
	{
		byte[] array = new byte[image.PixelWidth * image.PixelHeight * 4];
		image.CopyPixels(array, image.PixelWidth * 4, 0);
		return array;
	}

	// Token: 0x0600000C RID: 12 RVA: 0x00002AB0 File Offset: 0x00000CB0
	private IntPtr HitTest(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
	{
		IntPtr intPtr;
		if (msg == 33)
		{
			handled = true;
			intPtr = new IntPtr(3);
		}
		else
		{
			if (msg == 132)
			{
				long num = lParam.ToInt64();
				global::System.Windows.Point point = base.PointFromScreen(new global::System.Windows.Point((double)((short)(num & 65535L)), (double)((short)((num >> 16) & 65535L))));
				if (!this.expanded)
				{
					handled = true;
					return new IntPtr(this.TabBounds().Contains(point) ? 1 : (-1));
				}
				if (this.resultCard.Visibility == Visibility.Visible && new Rect(22.0, 82.0, base.Width - 44.0, base.Height - 102.0).Contains(point))
				{
					handled = true;
					return new IntPtr(1);
				}
				int num2 = (int)(point.X / base.ActualWidth * (double)this.restBitmap.PixelWidth);
				int num3 = (int)(point.Y / base.ActualHeight * (double)this.restBitmap.PixelHeight);
				if (num2 >= 0 && num3 >= 0 && num2 < this.restBitmap.PixelWidth && num3 < this.restBitmap.PixelHeight)
				{
					int num4 = (num3 * this.restBitmap.PixelWidth + num2) * 4 + 3;
					if ((double)this.restPixels[num4] * this.resting.Opacity + (double)this.peekPixels[num4] * this.peeking.Opacity < 20.0)
					{
						handled = true;
						return new IntPtr(-1);
					}
				}
			}
			intPtr = IntPtr.Zero;
		}
		return intPtr;
	}

	// Token: 0x0600000D RID: 13 RVA: 0x00002CB4 File Offset: 0x00000EB4
	private void AddMenu(string title, Action action)
	{
		global::System.Windows.Controls.MenuItem menuItem = new global::System.Windows.Controls.MenuItem
		{
			Header = title
		};
		menuItem.Click += delegate(object param0, RoutedEventArgs param1)
		{
			action();
		};
		base.ContextMenu.Items.Add(menuItem);
	}

	// Token: 0x0600000E RID: 14 RVA: 0x00002D08 File Offset: 0x00000F08
	private Rect TabBounds()
	{
		// 收起后留下的边条：宽一点、长一点，上面还有小狗头像
		const double thick = 36.0;
		const double length = 110.0;
		Rect rect;
		if (this.dockEdge == 0)
		{
			rect = new Rect(0.0, (base.Height - length) / 2.0, thick, length);
		}
		else if (this.dockEdge == 1)
		{
			rect = new Rect(base.Width - thick, (base.Height - length) / 2.0, thick, length);
		}
		else if (this.dockEdge == 2)
		{
			rect = new Rect((base.Width - length) / 2.0, 0.0, length, thick);
		}
		else
		{
			rect = new Rect((base.Width - length) / 2.0, base.Height - thick, length, thick);
		}
		return rect;
	}

	// Token: 0x0600000F RID: 15 RVA: 0x00002E50 File Offset: 0x00001050
	private void UpdateTab()
	{
		Rect rect = this.TabBounds();
		this.edgeTab.HorizontalAlignment = global::System.Windows.HorizontalAlignment.Left;
		this.edgeTab.VerticalAlignment = VerticalAlignment.Top;
		this.edgeTab.Margin = new Thickness(rect.Left, rect.Top, 0.0, 0.0);
		this.edgeTab.Width = rect.Width;
		this.edgeTab.Height = rect.Height;
	}

	// Token: 0x06000010 RID: 16 RVA: 0x00002ED8 File Offset: 0x000010D8
	private void ApplyHover(global::System.Windows.Point point, DateTime now)
	{
		bool flag = (this.expanded ? new Rect(0.0, 0.0, base.Width, base.Height).Contains(point) : this.TabBounds().Contains(point));
		if (flag || (this.card != null && this.card.IsVisible))
		{
			this.lastInside = now;
			this.SetExpanded(true);
		}
		else if (this.expanded && (now - this.lastInside).TotalMilliseconds >= 450.0)
		{
			this.SetExpanded(false);
		}
	}

	// Token: 0x06000011 RID: 17 RVA: 0x00002F80 File Offset: 0x00001180
	private void ToggleHead()
	{
		if (this.expanded)
		{
			this.SetRaised(!this.raised);
		}
	}

	// Token: 0x06000012 RID: 18 RVA: 0x00002FAB File Offset: 0x000011AB
	private void ShowResult(string status, string text)
	{
		this.resultStatus.Text = status;
		this.resultText.Text = text;
		this.resultCard.Visibility = Visibility.Visible;
	}

	// Token: 0x06000013 RID: 19 RVA: 0x00003184 File Offset: 0x00001384
	private void CopyCurrentRow()
	{
		if (this.expanded && !this.reading)
		{
			if (this.workerRunning)
			{
				this.ShowResult("暂时无法读取", "WPS 仍在响应，请稍后再试。");
			}
			else
			{
				IntPtr target = RowReader.GetForegroundWindow();
				this.reading = (this.workerRunning = true);
				int revision = ++this.readRevision;
				this.ShowResult("正在读取当前行", "读取业务员、被保人和备注…");
				this.readTimeout = new DispatcherTimer
				{
					Interval = TimeSpan.FromSeconds(5.0)
				};
				this.readTimeout.Tick += delegate(object param0, EventArgs param1)
				{
					this.readTimeout.Stop();
					this.readRevision++;
					this.reading = false;
					this.ShowResult("读取超时 · 未复制", "WPS 暂时没有响应，请完成当前操作后再试。");
				};
				this.readTimeout.Start();
				Thread thread = new Thread(new ThreadStart(delegate
				{
					RowResult result = null;
					string error = null;
					try
					{
						result = RowReader.Read(target);
					}
					catch (Exception ex)
					{
						error = ((ex is InvalidOperationException) ? ex.Message : "读取失败，请确认 WPS 正在显示目标工作表后重试。");
					}
					if (!this.Dispatcher.HasShutdownStarted)
					{
						this.Dispatcher.BeginInvoke(new Action(delegate
						{
							this.workerRunning = false;
							if (revision == this.readRevision)
							{
								this.readTimeout.Stop();
								if (error != null)
								{
									this.reading = false;
									this.ShowResult("未复制", error);
								}
								else
								{
									this.CopyResult(result, revision, 0);
								}
							}
						}), new object[0]);
					}
				}));
				thread.IsBackground = true;
				thread.SetApartmentState(ApartmentState.STA);
				thread.Start();
			}
		}
	}

	// Token: 0x06000014 RID: 20 RVA: 0x000032F8 File Offset: 0x000014F8
	private void CopyResult(RowResult result, int revision, int attempt)
	{
		if (revision == this.readRevision)
		{
			try
			{
				global::System.Windows.Clipboard.SetText(result.Text);
				this.reading = false;
				this.SetRaised(true);
				this.ShowResult("已复制 · 第 " + result.Row + " 行", result.Text);
				this.lastInside = DateTime.UtcNow;
				this.SendToFeishu(result);
			}
			catch (COMException)
			{
				if (attempt >= 2)
				{
					this.reading = false;
					this.ShowResult("剪贴板被占用 · 未复制", result.Text);
				}
				else
				{
					DispatcherTimer retry = new DispatcherTimer
					{
						Interval = TimeSpan.FromMilliseconds(120.0)
					};
					retry.Tick += delegate(object param0, EventArgs param1)
					{
						retry.Stop();
						this.CopyResult(result, revision, attempt + 1);
					};
					retry.Start();
				}
			}
		}
	}

	// 复制成功后：按 C 列机构把这条内容贴到飞书对应的人（只粘贴，不发送）。
	private void SendToFeishu(RowResult result)
	{
		string org = (result.Org ?? "").Trim();
		if (org.Length == 0)
		{
			this.ShowResult("已复制 · 第 " + result.Row + " 行 · C 列机构为空，没发飞书", result.Text);
			return;
		}

		string person = FeishuMap.Find(org);
		if (person == null)
		{
			this.ShowResult("已复制 · 第 " + result.Row + " 行 · 机构「" + org + "」没配飞书联系人", result.Text);
			return;
		}

		if (this.feishuSending)
		{
			return;
		}
		this.feishuSending = true;

		string text = result.Text;
		this.ShowResult("已复制 · 正在打开飞书给 " + person + "…", text);

		Thread thread = new Thread(new ThreadStart(delegate
		{
			string status;
			try
			{
				status = FeishuSender.Send(person, text);
			}
			catch (Exception ex)
			{
				status = "已复制 · 飞书那步出错：" + ex.Message;
			}
			if (!this.Dispatcher.HasShutdownStarted)
			{
				this.Dispatcher.BeginInvoke(new Action(delegate
				{
					this.feishuSending = false;
					this.ShowResult(status, text);
				}), new object[0]);
			}
		}));
		thread.IsBackground = true;
		thread.SetApartmentState(ApartmentState.STA);
		thread.Start();
	}

	// ---------------- 像素小狗动作 ----------------
	private const int DogScale = 8;

	private readonly DispatcherTimer animTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(110.0) };
	private readonly TranslateTransform hop = new TranslateTransform();
	private string[] animFrames;
	private double[] animDx;
	private double[] animDy;
	private int animIndex;
	private bool animIdleAfter;
	private int idleTick;
	private ConfirmCard card;
	private bool notifying;

	private void ShowFrame(string name, double dx, double dy)
	{
		BitmapSource bmp = PixelDog.Frame(name, Puppy.DogScale);
		this.resting.Source = bmp;
		this.restBitmap = bmp;
		this.restPixels = PixelDog.Pixels(name, Puppy.DogScale);
		this.hop.X = dx;
		this.hop.Y = dy;
	}

	private void Play(string[] frames, double[] dx, double[] dy, bool idleAfter)
	{
		this.animFrames = frames;
		this.animDx = dx;
		this.animDy = dy;
		this.animIndex = 0;
		this.animIdleAfter = idleAfter;
		this.StepAnim();
		this.animTimer.Start();
	}

	private void StepAnim()
	{
		if (this.animFrames == null)
		{
			this.animTimer.Stop();
			return;
		}
		if (this.animIndex < this.animFrames.Length)
		{
			int i = this.animIndex++;
			this.ShowFrame(this.animFrames[i], this.animDx == null ? 0.0 : this.animDx[i], this.animDy == null ? 0.0 : this.animDy[i]);
			return;
		}
		if (!this.animIdleAfter)
		{
			this.animTimer.Stop();
			this.ShowFrame("sit_a", 0.0, 0.0);
			return;
		}
		// 坐着时慢慢摇尾巴：大部分时间 sit_a，偶尔甩一下
		this.idleTick++;
		int phase = this.idleTick % 14;
		this.ShowFrame(phase == 10 || phase == 12 ? "sit_b" : "sit_a", 0.0, 0.0);
	}

	/// <summary>鼠标放上去：转一圈，然后坐下。</summary>
	private void PlaySpin()
	{
		string[] f = new string[] { "side_r", "front", "side_l", "back", "side_r", "front", "sit_a", "sit_b", "sit_a" };
		this.Play(f, null, null, true);
	}

	/// <summary>双击：前脚离地蹦跶、扭屁股、摇尾巴，跳完坐回去。</summary>
	private void PlayJump()
	{
		string[] f = new string[] { "hind_a", "hind_b", "hind_a", "hind_b", "hind_a", "hind_b", "hind_a", "hind_b", "hind_a", "hind_b", "hind_a", "hind_b", "front", "sit_a" };
		double[] dx = new double[] { -4, 4, -4, 4, -4, 4, -4, 4, -4, 4, -4, 4, 0, 0 };
		double[] dy = new double[] { -10, -18, -10, 0, -10, -18, -10, 0, -10, -18, -10, 0, 0, 0 };
		this.Play(f, dx, dy, true);
	}

	/// <summary>双击触发：读圈选的行 → 平台跑「补件通知」流程 → 卡片里预览，确认才发。</summary>
	private void TriggerNotify()
	{
		if (this.notifying)
		{
			return;
		}
		this.notifying = true;
		IntPtr target = RowReader.GetForegroundWindow();
		if (this.card == null || !this.card.IsLoaded)
		{
			this.card = new ConfirmCard();
			this.card.Closed += delegate(object param0, EventArgs param1)
			{
				this.card = null;
			};
		}
		this.card.ShowBusy("正在读台账里圈选的行…");
		this.card.Left = Math.Max(0.0, base.Left - this.card.Width - 8.0);
		this.card.Top = Math.Max(0.0, base.Top + base.Height - this.card.Height);
		this.card.Show();
		ConfirmCard current = this.card;
		Thread thread = new Thread(new ThreadStart(delegate
		{
			PlatformClient.StartResponse result = null;
			string error = null;
			try
			{
				System.Collections.Generic.List<LedgerRow> rows = SelectionReader.Read(target);
				if (rows.Count == 0)
				{
					error = "圈选的行里 M 列备注都是空的，没有要发的。";
				}
				else
				{
					result = PlatformClient.Start(rows);
					if (!result.Ok)
					{
						error = result.Error ?? "平台没返回原因";
					}
				}
			}
			catch (Exception ex)
			{
				error = ex.Message;
			}
			if (!this.Dispatcher.HasShutdownStarted)
			{
				this.Dispatcher.BeginInvoke(new Action(delegate
				{
					this.notifying = false;
					if (!current.IsLoaded)
					{
						return;
					}
					if (error != null)
					{
						current.ShowError(error);
					}
					else
					{
						current.ShowPreview(result);
					}
				}), new object[0]);
			}
		}));
		thread.IsBackground = true;
		thread.SetApartmentState(ApartmentState.STA);
		thread.Start();
	}

	// Token: 0x06000015 RID: 21 RVA: 0x0000343C File Offset: 0x0000163C
	private void ResetPose()
	{
		this.animTimer.Stop();
		this.ShowFrame("sit_a", 0.0, 0.0);
		this.animationRevision++;
		this.raised = false;
		this.resting.BeginAnimation(UIElement.OpacityProperty, null);
		this.peeking.BeginAnimation(UIElement.OpacityProperty, null);
		this.resting.Opacity = 1.0;
		this.peeking.Opacity = 0.0;
		this.resultCard.Visibility = Visibility.Collapsed;
	}

	// Token: 0x06000016 RID: 22 RVA: 0x00003564 File Offset: 0x00001764
	private void SetExpanded(bool value)
	{
		if (this.expanded != value)
		{
			this.expanded = value;
			if (value)
			{
				this.PlaySpin();
			}
			int revision = ++this.slideRevision;
			this.edgeTab.Visibility = (value ? Visibility.Collapsed : Visibility.Visible);
			double x = (value ? 0.0 : ((this.dockEdge == 0) ? (-base.Width) : ((this.dockEdge == 1) ? base.Width : 0.0)));
			double y = (value ? 0.0 : ((this.dockEdge == 2) ? (-base.Height) : ((this.dockEdge == 3) ? base.Height : 0.0)));
			TimeSpan timeSpan = TimeSpan.FromMilliseconds(240.0);
			this.slide.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(x, timeSpan)
			{
				EasingFunction = new CubicEase
				{
					EasingMode = EasingMode.EaseOut
				}
			});
			DoubleAnimation doubleAnimation = new DoubleAnimation(y, timeSpan)
			{
				EasingFunction = new CubicEase
				{
					EasingMode = EasingMode.EaseOut
				}
			};
			doubleAnimation.Completed += delegate(object param0, EventArgs param1)
			{
				if (revision == this.slideRevision)
				{
					this.slide.BeginAnimation(TranslateTransform.XProperty, null);
					this.slide.BeginAnimation(TranslateTransform.YProperty, null);
					this.slide.X = x;
					this.slide.Y = y;
					if (!this.expanded)
					{
						this.ResetPose();
					}
				}
			};
			this.slide.BeginAnimation(TranslateTransform.YProperty, doubleAnimation);
		}
	}

	// Token: 0x06000017 RID: 23 RVA: 0x000037A0 File Offset: 0x000019A0
	private void SetRaised(bool value)
	{
		if (this.raised != value)
		{
			this.raised = value;
			int revision = ++this.animationRevision;
			TimeSpan timeSpan = TimeSpan.FromMilliseconds(320.0);
			this.resting.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation((double)(this.raised ? 0 : 1), timeSpan));
			DoubleAnimation doubleAnimation = new DoubleAnimation((double)(this.raised ? 1 : 0), timeSpan);
			doubleAnimation.Completed += delegate(object param0, EventArgs param1)
			{
				if (revision == this.animationRevision)
				{
					this.resting.BeginAnimation(UIElement.OpacityProperty, null);
					this.peeking.BeginAnimation(UIElement.OpacityProperty, null);
					this.resting.Opacity = (double)(this.raised ? 0 : 1);
					this.peeking.Opacity = (double)(this.raised ? 1 : 0);
				}
			};
			this.peeking.BeginAnimation(UIElement.OpacityProperty, doubleAnimation);
		}
	}

	// Token: 0x06000018 RID: 24 RVA: 0x0000386C File Offset: 0x00001A6C
	private Rect WorkArea()
	{
		PresentationSource presentationSource = PresentationSource.FromVisual(this);
		Rect rect;
		if (presentationSource == null)
		{
			rect = SystemParameters.WorkArea;
		}
		else
		{
			Rectangle workingArea = Screen.FromHandle(new WindowInteropHelper(this).Handle).WorkingArea;
			Matrix transformFromDevice = presentationSource.CompositionTarget.TransformFromDevice;
			rect = new Rect(transformFromDevice.Transform(new global::System.Windows.Point((double)workingArea.Left, (double)workingArea.Top)), transformFromDevice.Transform(new global::System.Windows.Point((double)workingArea.Right, (double)workingArea.Bottom)));
		}
		return rect;
	}

	// Token: 0x06000019 RID: 25 RVA: 0x000038FC File Offset: 0x00001AFC
	private void DockNearest()
	{
		Rect rect = this.WorkArea();
		double[] array = new double[]
		{
			Math.Abs(base.Left - rect.Left),
			Math.Abs(base.Left + base.Width - rect.Right),
			Math.Abs(base.Top - rect.Top),
			Math.Abs(base.Top + base.Height - rect.Bottom)
		};
		int num = 0;
		for (int i = 1; i < array.Length; i++)
		{
			if (array[i] < array[num])
			{
				num = i;
			}
		}
		this.DockToEdge(rect, num);
	}

	// Token: 0x0600001A RID: 26 RVA: 0x000039B8 File Offset: 0x00001BB8
	private void DockToEdge(Rect area, int edge)
	{
		this.dockEdge = edge;
		base.Left = Math.Max(area.Left, Math.Min(base.Left, area.Right - base.Width));
		base.Top = Math.Max(area.Top, Math.Min(base.Top, area.Bottom - base.Height));
		if (edge == 0)
		{
			base.Left = area.Left;
		}
		if (edge == 1)
		{
			base.Left = area.Right - base.Width;
		}
		if (edge == 2)
		{
			base.Top = area.Top;
		}
		if (edge == 3)
		{
			base.Top = area.Bottom - base.Height;
		}
		this.UpdateTab();
	}

	// Token: 0x0600001B RID: 27 RVA: 0x00003AA0 File Offset: 0x00001CA0
	private void Restore()
	{
		try
		{
			string[] array = File.ReadAllLines(this.settings);
			double num;
			double num2;
			if (array.Length >= 2 && double.TryParse(array[0], out num) && double.TryParse(array[1], out num2) && !double.IsNaN(num) && !double.IsNaN(num2) && !double.IsInfinity(num) && !double.IsInfinity(num2))
			{
				base.Left = num;
				base.Top = num2;
			}
		}
		catch (IOException)
		{
		}
		catch (UnauthorizedAccessException)
		{
		}
	}

	// Token: 0x0600001C RID: 28 RVA: 0x00003B3C File Offset: 0x00001D3C
	private void Save()
	{
		try
		{
			Directory.CreateDirectory(Path.GetDirectoryName(this.settings));
			File.WriteAllLines(this.settings, new string[]
			{
				base.Left.ToString(),
				base.Top.ToString(),
				base.Width.ToString()
			});
		}
		catch (IOException)
		{
		}
		catch (UnauthorizedAccessException)
		{
		}
	}

	// Token: 0x0600001D RID: 29 RVA: 0x00003BD0 File Offset: 0x00001DD0
	private void Snapshot(string name)
	{
		base.UpdateLayout();
		RenderTargetBitmap renderTargetBitmap = new RenderTargetBitmap((int)base.Width, (int)base.Height, 96.0, 96.0, PixelFormats.Pbgra32);
		renderTargetBitmap.Render(this.viewport);
		PngBitmapEncoder pngBitmapEncoder = new PngBitmapEncoder();
		pngBitmapEncoder.Frames.Add(BitmapFrame.Create(renderTargetBitmap));
		using (FileStream fileStream = File.Create(name))
		{
			pngBitmapEncoder.Save(fileStream);
		}
	}

	// Token: 0x0600001E RID: 30 RVA: 0x0000435C File Offset: 0x0000255C
	private void RunTest()
	{
		DispatcherTimer timer = new DispatcherTimer
		{
			Interval = TimeSpan.FromMilliseconds(600.0)
		};
		int stage = 0;
		Action verify = delegate
		{
			if (Math.Abs(base.Width - 200.0) > 1.0 || base.ContextMenu.Items.Count != 1)
			{
				throw new Exception("固定小号检查失败");
			}
			if (this.restBitmap.PixelWidth != this.peekBitmap.PixelWidth || this.restBitmap.PixelHeight != this.peekBitmap.PixelHeight)
			{
				throw new Exception("素材尺寸不一致");
			}
		};
		try
		{
			verify();
			Rect rect = this.WorkArea();
			for (int i = 0; i < 4; i++)
			{
				this.DockToEdge(rect, i);
				double num = ((i == 0) ? (base.Left - rect.Left) : ((i == 1) ? (base.Left + base.Width - rect.Right) : ((i == 2) ? (base.Top - rect.Top) : (base.Top + base.Height - rect.Bottom))));
				if (Math.Abs(num) > 1.0 || !new Rect(0.0, 0.0, base.Width, base.Height).Contains(this.TabBounds()))
				{
					throw new Exception("贴边或唤出条位置错误");
				}
			}
			this.ApplyHover(new global::System.Windows.Point(base.Width / 2.0, base.Height / 2.0), DateTime.UtcNow);
			if (this.raised || !this.expanded)
			{
				throw new Exception("悬停不应触发探头");
			}
			this.Snapshot("验收-趴着.png");
			this.ToggleHead();
			timer.Tick += delegate(object param0, EventArgs param1)
			{
				try
				{
					if (stage == 0)
					{
						if (!this.raised || this.peeking.Opacity < 0.99)
						{
							throw new Exception("双击探头失败");
						}
						this.ShowResult("已复制 · 第 4194 行", RowReader.Format("赵次红", "李毅然", "缺少门诊费用清单"));
						this.Snapshot("验收-文字卡片.png");
						this.Snapshot("验收-探头.png");
						this.ApplyHover(new global::System.Windows.Point(-20.0, -20.0), DateTime.UtcNow.AddSeconds(1.0));
						if (this.expanded)
						{
							throw new Exception("移出未触发隐藏");
						}
					}
					else if (stage == 1)
					{
						if (this.expanded || this.raised || this.resting.Opacity < 0.99 || this.peeking.Opacity > 0.01 || this.resting.HasAnimatedProperties || this.peeking.HasAnimatedProperties || Math.Abs(this.slide.Y - this.Height) > 1.0)
						{
							throw new Exception("隐藏或复原失败");
						}
						this.Snapshot("验收-隐藏.png");
						Rect rect2 = this.TabBounds();
						this.ApplyHover(new global::System.Windows.Point(rect2.Left + rect2.Width / 2.0, rect2.Top + rect2.Height / 2.0), DateTime.UtcNow);
						if (!this.expanded || this.raised)
						{
							throw new Exception("边缘唤出或初始状态错误");
						}
					}
					else if (stage == 2)
					{
						if (Math.Abs(this.slide.X) > 0.1 || Math.Abs(this.slide.Y) > 0.1)
						{
							throw new Exception("展开位置错误");
						}
						this.Snapshot("验收-再次唤出.png");
						this.SetExpanded(false);
						this.SetExpanded(true);
						this.SetExpanded(false);
					}
					else if (stage == 3)
					{
						if (this.expanded || this.raised || Math.Abs(this.slide.Y - this.Height) > 1.0)
						{
							throw new Exception("快速切换后状态错误");
						}
						this.SetExpanded(true);
					}
					else if (stage == 4)
					{
						this.DockToEdge(this.WorkArea(), 0);
						this.SetExpanded(false);
					}
					else if (stage == 5)
					{
						if (Math.Abs(this.slide.X + this.Width) > 1.0 || Math.Abs(this.slide.Y) > 1.0)
						{
							throw new Exception("左侧隐藏方向错误");
						}
						this.SetExpanded(true);
					}
					else if (stage == 6)
					{
						this.DockToEdge(this.WorkArea(), 1);
						this.SetExpanded(false);
					}
					else if (stage == 7)
					{
						if (Math.Abs(this.slide.X - this.Width) > 1.0 || Math.Abs(this.slide.Y) > 1.0)
						{
							throw new Exception("右侧隐藏方向错误");
						}
						this.SetExpanded(true);
					}
					else if (stage == 8)
					{
						this.DockToEdge(this.WorkArea(), 2);
						this.SetExpanded(false);
					}
					else
					{
						if (Math.Abs(this.slide.Y + this.Height) > 1.0 || Math.Abs(this.slide.X) > 1.0)
						{
							throw new Exception("顶部隐藏方向错误");
						}
						verify();
						timer.Stop();
						File.WriteAllText("验收结果.txt", "通过：固定小号、四边贴靠及隐藏方向、悬停展开且不探头、双击探头动作、离开自动隐藏、隐藏后恢复初始姿态、边缘重新唤出、快速切换稳定、WPF 实际渲染。\r\n");
						this.Close();
						return;
					}
					stage++;
				}
				catch (Exception ex2)
				{
					timer.Stop();
					File.WriteAllText("验收结果.txt", ex2.ToString());
					Environment.ExitCode = 1;
					this.Close();
				}
			};
			timer.Start();
		}
		catch (Exception ex)
		{
			timer.Stop();
			File.WriteAllText("验收结果.txt", ex.ToString());
			Environment.ExitCode = 1;
			base.Close();
		}
	}

	// Token: 0x0600001F RID: 31 RVA: 0x000048E8 File Offset: 0x00002AE8
	private void RunFlowTest()
	{
		DispatcherTimer timer = new DispatcherTimer
		{
			Interval = TimeSpan.FromMilliseconds(200.0)
		};
		Puppy.CursorPoint previousCursor;
		Puppy.GetCursorPos(out previousCursor);
		try
		{
			IntPtr root;
			object activeObject = Marshal.GetActiveObject("ket.Application");
			try
			{
				root = Puppy.GetAncestor(new IntPtr(Convert.ToInt64(((dynamic)activeObject).Hwnd)), 2U);
			}
			finally
			{
				Marshal.ReleaseComObject(activeObject);
			}
			RowResult expected = RowReader.Read(root);
			if (!Puppy.SetForegroundWindow(root))
			{
				throw new Exception("无法切换到 WPS 测试前台");
			}
			int stage = 0;
			timer.Tick += delegate(object param0, EventArgs param1)
			{
				try
				{
					if (stage == 0)
					{
						if (RowReader.GetForegroundWindow() != root)
						{
							throw new Exception("WPS 不是前台窗口");
						}
						global::System.Windows.Point point = this.PointToScreen(new global::System.Windows.Point(this.Width / 2.0, this.Height * 0.7));
						Puppy.SetCursorPos((int)point.X, (int)point.Y);
						Puppy.mouse_event(2U, 0U, 0U, 0U, UIntPtr.Zero);
						Puppy.mouse_event(4U, 0U, 0U, 0U, UIntPtr.Zero);
					}
					else if (stage == 1)
					{
						Puppy.mouse_event(2U, 0U, 0U, 0U, UIntPtr.Zero);
						Puppy.mouse_event(4U, 0U, 0U, 0U, UIntPtr.Zero);
					}
					else if (!this.reading && this.resultStatus.Text.StartsWith("已复制"))
					{
						if (global::System.Windows.Clipboard.GetText() != expected.Text || this.resultText.Text != expected.Text)
						{
							throw new Exception("剪贴板或栅栏文字不符");
						}
						if (RowReader.GetForegroundWindow() != root || RowReader.Read(root).Row != expected.Row)
						{
							throw new Exception("点击后焦点或选择改变");
						}
						this.Snapshot("验收-双击完整流程.png");
						File.WriteAllText("双击验收结果.txt", "通过：WPS 外层窗口在前台，系统鼠标输入双击真实浮窗，读取当前第 " + expected.Row + " 行，栅栏文字与系统剪贴板一致，WPS 焦点和选中行保持不变。\r\n");
						timer.Stop();
						Puppy.SetCursorPos(previousCursor.X, previousCursor.Y);
						this.Close();
						return;
					}
					else if (stage > 30)
					{
						throw new Exception("双击流程未完成：" + this.resultStatus.Text + " / " + this.resultText.Text);
					}
					stage++;
				}
				catch (Exception ex2)
				{
					timer.Stop();
					Puppy.SetCursorPos(previousCursor.X, previousCursor.Y);
					File.WriteAllText("双击验收结果.txt", ex2.ToString());
					Environment.ExitCode = 1;
					this.Close();
				}
			};
			timer.Start();
		}
		catch (Exception ex)
		{
			File.WriteAllText("双击验收结果.txt", ex.ToString());
			Environment.ExitCode = 1;
			base.Close();
		}
	}

	// Token: 0x04000001 RID: 1
	private readonly global::System.Windows.Controls.Image resting = new global::System.Windows.Controls.Image();

	// Token: 0x04000002 RID: 2
	private readonly global::System.Windows.Controls.Image peeking = new global::System.Windows.Controls.Image();

	// Token: 0x04000003 RID: 3
	private readonly Grid scene = new Grid();

	// Token: 0x04000004 RID: 4
	private readonly Grid viewport = new Grid
	{
		ClipToBounds = true
	};

	// Token: 0x04000005 RID: 5
	private readonly TranslateTransform slide = new TranslateTransform();

	// Token: 0x04000006 RID: 6
	private readonly Border edgeTab = new Border
	{
		// 收起时留在屏幕边上的小条：橙色底 + 小狗头像，一眼能认出是它
		Background = new SolidColorBrush(global::System.Windows.Media.Color.FromRgb(233, 169, 63)),
		BorderBrush = new SolidColorBrush(global::System.Windows.Media.Color.FromRgb(byte.MaxValue, byte.MaxValue, byte.MaxValue)),
		BorderThickness = new Thickness(1.5),
		CornerRadius = new CornerRadius(6.0),
		Visibility = Visibility.Collapsed,
		Child = new TextBlock
		{
			Text = "🐶",
			FontSize = 20.0,
			HorizontalAlignment = global::System.Windows.HorizontalAlignment.Center,
			VerticalAlignment = VerticalAlignment.Center
		}
	};

	// Token: 0x04000007 RID: 7
	private readonly Border resultCard = new Border
	{
		Background = new SolidColorBrush(global::System.Windows.Media.Color.FromRgb(byte.MaxValue, 248, 225)),
		BorderBrush = new SolidColorBrush(global::System.Windows.Media.Color.FromRgb(188, 130, 54)),
		BorderThickness = new Thickness(1.0),
		CornerRadius = new CornerRadius(6.0),
		Padding = new Thickness(8.0),
		Margin = new Thickness(22.0, 82.0, 22.0, 20.0),
		Visibility = Visibility.Collapsed
	};

	// Token: 0x04000008 RID: 8
	private readonly TextBlock resultStatus = new TextBlock
	{
		FontSize = 10.0,
		Foreground = global::System.Windows.Media.Brushes.SaddleBrown,
		Margin = new Thickness(0.0, 0.0, 0.0, 5.0),
		TextWrapping = TextWrapping.Wrap
	};

	// Token: 0x04000009 RID: 9
	private readonly TextBlock resultText = new TextBlock
	{
		FontFamily = new global::System.Windows.Media.FontFamily("Microsoft YaHei"),
		FontSize = 14.0,
		Foreground = global::System.Windows.Media.Brushes.Black,
		TextWrapping = TextWrapping.Wrap
	};

	// Token: 0x0400000A RID: 10
	private bool reading;

	// 正在往飞书里贴内容时为 true，避免连点叠加
	private bool feishuSending;

	// Token: 0x0400000B RID: 11
	private bool workerRunning;

	// Token: 0x0400000C RID: 12
	private int readRevision;

	// Token: 0x0400000D RID: 13
	private DispatcherTimer readTimeout;

	// Token: 0x0400000E RID: 14
	private static bool flowTestMode;

	// Token: 0x0400000F RID: 15
	private BitmapSource restBitmap;

	// Token: 0x04000010 RID: 16
	private BitmapSource peekBitmap;

	// Token: 0x04000011 RID: 17
	private byte[] restPixels;

	// Token: 0x04000012 RID: 18
	private byte[] peekPixels;

	// Token: 0x04000013 RID: 19
	private bool raised;

	// Token: 0x04000014 RID: 20
	private global::System.Windows.Point pressed;

	// Token: 0x04000015 RID: 21
	private bool dragging;

	// Token: 0x04000016 RID: 22
	private bool moving;

	// Token: 0x04000017 RID: 23
	private int animationRevision;

	// Token: 0x04000018 RID: 24
	private int dockEdge = 3;

	// Token: 0x04000019 RID: 25
	private bool expanded = true;

	// Token: 0x0400001A RID: 26
	private int slideRevision;

	// Token: 0x0400001B RID: 27
	// 启动后先完整展开 5 秒再自动贴边收起，不然刚开就被收起来，会以为没启动。
	private DateTime lastInside = DateTime.UtcNow.AddSeconds(5);

	// Token: 0x0400001C RID: 28
	private readonly DispatcherTimer hoverTimer = new DispatcherTimer
	{
		Interval = TimeSpan.FromMilliseconds(40.0)
	};

	// 定时把窗口顶回最上层，避免被最大化窗口盖住
	private readonly DispatcherTimer topmostTimer = new DispatcherTimer
	{
		Interval = TimeSpan.FromSeconds(2.0)
	};

	// Token: 0x0400001D RID: 29
	private readonly bool test;

	// Token: 0x0400001E RID: 30
	private readonly string settings = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "桌面小狗", "位置.txt");

	// Token: 0x02000003 RID: 3
	private struct CursorPoint
	{
		// Token: 0x0400001F RID: 31
		public int X;

		// Token: 0x04000020 RID: 32
		public int Y;
	}

}
