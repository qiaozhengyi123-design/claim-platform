using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

/// <summary>台账里圈选的一行（只收 M 列备注有值的）。</summary>
public sealed class LedgerRow
{
	public int Row;
	public string Org;      // C 机构
	public string Insured;  // E 被保人
	public string Date;     // H 立案日期（显示文本）
	public string Agent;    // L 业务员
	public string Remark;   // M 备注
}

/// <summary>
/// 读 WPS 表格里当前圈选的区域：每一行取 C/E/H/L/M，M 为空的跳过。
/// 用户口径（2026-12-01）：圈定单元格，圈到的行里 M 列有值的都发。
/// </summary>
public static class SelectionReader
{
	private const int MaxRows = 500;

	[DllImport("user32.dll")]
	private static extern IntPtr GetAncestor(IntPtr window, uint flags);

	private static void Release(object value)
	{
		if (value != null && Marshal.IsComObject(value))
		{
			Marshal.ReleaseComObject(value);
		}
	}

	private static string Cell(dynamic sheet, string address)
	{
		object range = null;
		try
		{
			range = sheet.Range[address];
			object text = ((dynamic)range).Text;
			return Convert.ToString(text ?? "").Trim();
		}
		finally
		{
			Release(range);
		}
	}

	public static List<LedgerRow> Read(IntPtr target)
	{
		if (GetAncestor(target, 2U) == IntPtr.Zero)
		{
			throw new InvalidOperationException("先在 WPS 台账里圈选要发的行，再双击小狗。");
		}
		object app = null;
		object sheet = null;
		object selection = null;
		try
		{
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
				throw new InvalidOperationException("没连上 WPS 表格：先在台账里圈选几行（别停在编辑状态），再双击小狗。");
			}
			dynamic wps = app;
			sheet = wps.ActiveSheet;
			selection = wps.Selection;
			if (sheet == null || selection == null)
			{
				throw new InvalidOperationException("请在 WPS 台账里圈选要发的行。");
			}
			if (!Cell(sheet, "E2").Contains("被保人") || !Cell(sheet, "L2").Contains("业务员") || !Cell(sheet, "M2").Contains("备注"))
			{
				throw new InvalidOperationException("表头不匹配：需要第 2 行 E 列为被保人、L 列为业务员、M 列为备注。");
			}

			// 圈选可能是多块（按住 Ctrl 选的），逐块取行号，去重
			SortedSet<int> rows = new SortedSet<int>();
			dynamic sel = selection;
			int areaCount = Convert.ToInt32(sel.Areas.Count);
			for (int a = 1; a <= areaCount; a++)
			{
				dynamic area = sel.Areas[a];
				int first = Convert.ToInt32(area.Row);
				int count = Convert.ToInt32(area.Rows.Count);
				Release(area);
				for (int r = first; r < first + count; r++)
				{
					if (r > 2)
					{
						rows.Add(r);
					}
					if (rows.Count > MaxRows)
					{
						throw new InvalidOperationException("圈选超过 " + MaxRows + " 行了，请少圈一点（整列选中也会这样）。");
					}
				}
			}

			List<LedgerRow> list = new List<LedgerRow>();
			foreach (int r in rows)
			{
				string remark = Cell(sheet, "M" + r);
				if (remark.Length == 0)
				{
					continue;
				}
				list.Add(new LedgerRow
				{
					Row = r,
					Org = Cell(sheet, "C" + r),
					Insured = Cell(sheet, "E" + r),
					Date = Cell(sheet, "H" + r),
					Agent = Cell(sheet, "L" + r),
					Remark = remark.Replace("\r\n", "；").Replace("\r", "；").Replace("\n", "；")
				});
			}
			return list;
		}
		catch (COMException)
		{
			throw new InvalidOperationException("WPS 正忙或正在编辑单元格，请完成编辑后再双击；没有改动表格。");
		}
		finally
		{
			Release(selection);
			Release(sheet);
			Release(app);
		}
	}
}
