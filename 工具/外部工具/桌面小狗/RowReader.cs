using System;
using System.Runtime.InteropServices;
using System.Threading;

/// <summary>
/// 从 WPS 表格（ket.Application）读取当前活动单元格所在行的三列，拼成一句话。
/// 列位置固定在表头第 2 行：L=业务员，E=被保人，M=备注。
/// 这个类是「整理后」的源码：行为与 v1.0.0 的 ddg.exe 一致，只是去掉了反编译产物里的动态调用管道。
/// </summary>
public static class RowReader
{
	private const uint GaRoot = 2U;

	/// <summary>表头校验用到的三列（第 2 行）。</summary>
	private const string HeaderCustomerColumn = "E2";
	private const string HeaderAgentColumn = "L2";
	private const string HeaderRemarkColumn = "M2";

	[DllImport("user32.dll")]
	public static extern IntPtr GetForegroundWindow();

	[DllImport("user32.dll")]
	private static extern IntPtr GetAncestor(IntPtr window, uint flags);

	[DllImport("user32.dll")]
	private static extern bool IsWindowVisible(IntPtr window);

	/// <summary>把三列拼成「业务员客户被保人，备注」；任一列为空或单元格报错时抛出可直接展示的提示。</summary>
	public static string Format(string agent, string customer, string remark)
	{
		agent = Clean(agent);
		customer = Clean(customer);
		remark = Clean(remark);
		if (agent.Length == 0 || customer.Length == 0 || remark.Length == 0)
		{
			throw new InvalidOperationException("这一行业务员、被保人或备注为空，请检查 L、E、M 列。");
		}
		string[] values = new string[] { agent, customer, remark };
		for (int i = 0; i < values.Length; i++)
		{
			if (values[i].StartsWith("#"))
			{
				throw new InvalidOperationException("这一行存在单元格错误，请先检查表格。");
			}
		}
		return agent + "客户" + customer + "，" + remark;
	}

	/// <summary>去首尾空白，单元格里的换行改成中文分号，避免粘贴后断行。</summary>
	private static string Clean(string text)
	{
		return (text ?? "").Trim().Replace("\r\n", "；").Replace("\r", "；").Replace("\n", "；");
	}

	private static void Release(object value)
	{
		if (value != null && Marshal.IsComObject(value))
		{
			Marshal.ReleaseComObject(value);
		}
	}

	/// <summary>两个 COM 对象是否指向同一个底层对象（判断读取期间有没有切换工作表/工作簿）。</summary>
	private static bool SameObject(object first, object second)
	{
		IntPtr firstPtr = Marshal.GetIUnknownForObject(first);
		IntPtr secondPtr = IntPtr.Zero;
		bool same;
		try
		{
			secondPtr = Marshal.GetIUnknownForObject(second);
			same = firstPtr == secondPtr;
		}
		finally
		{
			Marshal.Release(firstPtr);
			if (secondPtr != IntPtr.Zero)
			{
				Marshal.Release(secondPtr);
			}
		}
		return same;
	}

	/// <summary>读一个单元格的显示文本（Range.Text），读完立刻释放 Range。</summary>
	private static string Cell(dynamic sheet, string address)
	{
		object range = null;
		try
		{
			range = sheet.Range[address];
			return Convert.ToString(((dynamic)range).Text);
		}
		finally
		{
			Release(range);
		}
	}

	/// <summary>
	/// 读取 <paramref name="target"/>（双击时小狗拿到的前台窗口）所在 WPS 表格的当前行。
	/// 会校验：前台确实是这个 WPS 窗口、表头是预期布局、读取过程中选中行没有变化。
	/// </summary>
	public static RowResult Read(IntPtr target)
	{
		IntPtr targetRoot = GetAncestor(target, GaRoot);
		if (targetRoot == IntPtr.Zero)
		{
			throw new InvalidOperationException("请先在 WPS 表格中选中要复制的行，再双击小狗。");
		}

		object app = null;
		object workbook = null;
		object sheet = null;
		object activeCell = null;
		object currentCell = null;
		try
		{
			// WPS 正在单元格里编辑、或者刚弹窗时会短暂连不上，重试几次再报错。
			for (int attempt = 0; attempt < 3 && app == null; attempt++)
			{
				try
				{
					app = Marshal.GetActiveObject("ket.Application");
				}
				catch (COMException)
				{
					Thread.Sleep(350);
				}
			}
			if (app == null)
			{
				throw new InvalidOperationException("没连上 WPS 表格：先在表格里点一个格子（别停在编辑状态），再双击小狗。");
			}

			dynamic wps = app;

			// 前台窗口必须是这个 WPS 实例的主窗口，避免双击时前台其实换成了别的程序。
			IntPtr wpsWindow = new IntPtr(Convert.ToInt64(wps.Hwnd));
			if (GetAncestor(wpsWindow, GaRoot) != targetRoot || !IsWindowVisible(wpsWindow))
			{
				throw new InvalidOperationException("当前前台窗口不是已连接的 WPS 表格，请点击目标表格后再双击小狗。");
			}

			workbook = wps.ActiveWorkbook;
			sheet = wps.ActiveSheet;
			activeCell = wps.ActiveCell;
			if (workbook == null || sheet == null || activeCell == null)
			{
				throw new InvalidOperationException("请在 WPS 工作表中选中一个单元格。");
			}

			int row = Convert.ToInt32(((dynamic)activeCell).Row);
			if (row <= 2)
			{
				throw new InvalidOperationException("当前选中的是表头，请选中客户数据行。");
			}

			// 表头必须还是「E2=被保人、L2=业务员、M2=备注」，否则下面的列号就不可信。
			if (!Cell(sheet, HeaderCustomerColumn).Contains("被保人")
				|| !Cell(sheet, HeaderAgentColumn).Contains("业务员")
				|| !Cell(sheet, HeaderRemarkColumn).Contains("备注"))
			{
				throw new InvalidOperationException("表头不匹配：需要第 2 行 E 列为被保人、L 列为业务员、M 列为备注。");
			}

			string text = Format(Cell(sheet, "L" + row), Cell(sheet, "E" + row), Cell(sheet, "M" + row));

			// C 列机构：决定这条消息该发给飞书里的谁。空着也照常返回，由调用方提示。
			string org = Cell(sheet, "C" + row);

			// 读三列期间用户可能切了行/切了表，拼出来的句子就张冠李戴，所以再核对一次。
			object currentSheet = null;
			object currentWorkbook = null;
			try
			{
				currentCell = wps.ActiveCell;
				currentSheet = wps.ActiveSheet;
				currentWorkbook = wps.ActiveWorkbook;

				bool changed = Convert.ToInt32(((dynamic)currentCell).Row) != row
					|| !SameObject(currentSheet, sheet)
					|| !SameObject(currentWorkbook, workbook);
				if (changed)
				{
					throw new InvalidOperationException("读取时选择发生了变化，请停留在目标行后重试。");
				}
			}
			finally
			{
				Release(currentSheet);
				Release(currentWorkbook);
			}

			return new RowResult
			{
				Row = row,
				Text = text,
				Org = org
			};
		}
		catch (COMException)
		{
			throw new InvalidOperationException("WPS 正忙或当前编辑状态暂不允许读取，请完成编辑后重试；没有改动表格或剪贴板。");
		}
		finally
		{
			Release(currentCell);
			Release(activeCell);
			Release(sheet);
			Release(workbook);
			Release(app);
		}
	}
}
