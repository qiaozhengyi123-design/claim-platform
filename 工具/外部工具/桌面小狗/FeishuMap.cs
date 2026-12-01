using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

/// <summary>
/// C 列「机构」→ 飞书里的人。
/// 内置 6 组默认值；exe 同目录放了「飞书联系人.txt」时以文件为准，一行一个 `机构=姓名`。
/// </summary>
internal static class FeishuMap
{
	private const string FileName = "飞书联系人.txt";

	private static Dictionary<string, string> map;

	public static string Find(string org)
	{
		if (org == null)
		{
			return null;
		}
		org = org.Trim();
		if (org.Length == 0)
		{
			return null;
		}

		EnsureLoaded();

		string person;
		if (map.TryGetValue(org, out person))
		{
			return person;
		}

		// 单元格里可能写成「孟津营销服务部」这类，按包含关系兜一下
		foreach (KeyValuePair<string, string> pair in map)
		{
			if (org.IndexOf(pair.Key, StringComparison.Ordinal) >= 0)
			{
				return pair.Value;
			}
		}
		return null;
	}

	private static void EnsureLoaded()
	{
		if (map != null)
		{
			return;
		}

		Dictionary<string, string> loaded = new Dictionary<string, string>(StringComparer.Ordinal);
		loaded["孟津"] = "张亚静";
		loaded["嵩县"] = "温炆龙";
		loaded["伊川"] = "张艳艳";
		loaded["宜阳"] = "季冰辉";
		loaded["本部"] = "车四通";
		loaded["偃师"] = "戚争艳";

		try
		{
			string path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, FileName);
			if (File.Exists(path))
			{
				string[] lines = File.ReadAllLines(path, Encoding.UTF8);
				for (int i = 0; i < lines.Length; i++)
				{
					string line = lines[i].Trim();
					if (line.Length == 0 || line.StartsWith("#"))
					{
						continue;
					}
					int split = line.IndexOf('=');
					if (split <= 0)
					{
						continue;
					}
					string key = line.Substring(0, split).Trim();
					string value = line.Substring(split + 1).Trim();
					if (key.Length > 0 && value.Length > 0)
					{
						loaded[key] = value;
					}
				}
			}
		}
		catch (IOException)
		{
		}
		catch (UnauthorizedAccessException)
		{
		}

		map = loaded;
	}
}
