using System;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

/// <summary>小狗旁边弹出的确认卡片：列出「发给谁、发什么」，点「确认发送」才让平台真发。</summary>
public sealed class ConfirmCard : Window
{
	private readonly TextBlock title = new TextBlock { FontSize = 14, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 6), TextWrapping = TextWrapping.Wrap };
	private readonly TextBlock body = new TextBlock { FontFamily = new FontFamily("Microsoft YaHei"), FontSize = 13, TextWrapping = TextWrapping.Wrap };
	private readonly Button ok = new Button { Content = "确认发送", Padding = new Thickness(14, 4, 14, 4), Margin = new Thickness(0, 0, 8, 0) };
	private readonly Button cancel = new Button { Content = "取消", Padding = new Thickness(14, 4, 14, 4) };
	private string runId;

	public ConfirmCard()
	{
		Title = "补件通知";
		Width = 380;
		Height = 460;
		WindowStyle = WindowStyle.ToolWindow;
		ResizeMode = ResizeMode.CanResizeWithGrip;
		Topmost = true;
		ShowInTaskbar = false;
		Background = new SolidColorBrush(Color.FromRgb(255, 248, 225));
		StackPanel buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 8, 0, 0) };
		buttons.Children.Add(ok);
		buttons.Children.Add(cancel);
		DockPanel root = new DockPanel { Margin = new Thickness(12) };
		DockPanel.SetDock(title, Dock.Top);
		DockPanel.SetDock(buttons, Dock.Bottom);
		root.Children.Add(title);
		root.Children.Add(buttons);
		root.Children.Add(new ScrollViewer { Content = body, VerticalScrollBarVisibility = ScrollBarVisibility.Auto });
		Content = root;
		cancel.Click += delegate { Close(); };
		ok.Click += delegate { Send(); };
	}

	public void ShowBusy(string text)
	{
		title.Text = text;
		body.Text = "";
		ok.Visibility = Visibility.Collapsed;
		cancel.Content = "关闭";
	}

	public void ShowError(string text)
	{
		title.Text = "没发";
		title.Foreground = Brushes.Firebrick;
		body.Text = text;
		ok.Visibility = Visibility.Collapsed;
		cancel.Content = "关闭";
	}

	public void ShowPreview(PlatformClient.StartResponse r)
	{
		runId = r.RunId;
		int n = r.Messages == null ? 0 : r.Messages.Count;
		System.Text.StringBuilder sb = new System.Text.StringBuilder();
		if (r.Problems != null && r.Problems.Count > 0)
		{
			sb.AppendLine("⚠ 这些行不会发：");
			foreach (string p in r.Problems)
			{
				sb.AppendLine("  · " + p);
			}
			sb.AppendLine();
		}
		if (n > 0)
		{
			foreach (PlatformClient.Message m in r.Messages)
			{
				sb.AppendLine("【发给 " + m.To + "】");
				sb.AppendLine(m.Text);
				sb.AppendLine();
			}
		}
		title.Text = n > 0 ? ("要发给 " + n + " 个人，看一眼再发：") : "没有要发的";
		body.Text = sb.ToString();
		ok.Visibility = n > 0 ? Visibility.Visible : Visibility.Collapsed;
		cancel.Content = n > 0 ? "取消" : "关闭";
	}

	private void Send()
	{
		ok.IsEnabled = false;
		cancel.IsEnabled = false;
		title.Text = "正在发…";
		string id = runId;
		Thread t = new Thread(delegate ()
		{
			string head;
			string text;
			try
			{
				PlatformClient.ConfirmResponse r = PlatformClient.Confirm(id);
				head = r.Ok ? (r.Summary ?? "发完了") : ("没发成：" + (r.Error ?? ""));
				text = (r.Failed != null && r.Failed.Count > 0) ? ("失败的：\n" + string.Join("\n", r.Failed.ToArray())) : "";
			}
			catch (Exception ex)
			{
				head = "没发成";
				text = ex.Message;
			}
			Dispatcher.BeginInvoke(new Action(delegate
			{
				title.Text = head;
				body.Text = text;
				ok.Visibility = Visibility.Collapsed;
				cancel.IsEnabled = true;
				cancel.Content = "关闭";
			}));
		});
		t.IsBackground = true;
		t.Start();
	}
}
