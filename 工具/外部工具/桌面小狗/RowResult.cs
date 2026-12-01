using System;

/// <summary>一行读取结果：行号、拼好的文本、C 列机构。</summary>
public sealed class RowResult
{
	public int Row;

	public string Text;

	/// <summary>C 列「机构」，用来决定这条消息该发给飞书里的谁。</summary>
	public string Org;
}
