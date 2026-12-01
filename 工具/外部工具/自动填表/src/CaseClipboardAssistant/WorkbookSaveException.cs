using System;

namespace CaseClipboardAssistant
{
	// 单元格已写入，但工作簿没有真正保存到文件。
	// 这类情况绝不能被当成“写入成功”，否则整包会被清空、数据丢失。
	public class WorkbookSaveException : Exception
	{
		public WorkbookSaveException(string message)
			: base(message)
		{
		}
	}
}
