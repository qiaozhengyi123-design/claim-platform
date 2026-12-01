using System;
using System.Runtime.InteropServices;

/// <summary>
/// 判断自己是不是在「低完整性」沙箱里跑（比如从聊天窗口里点开文件）。
/// 低权限进程连不上 WPS 的 COM 接口，必须先提示用户换个方式启动。
/// </summary>
internal static class Integrity
{
	private const uint ProcessQueryLimitedInformation = 0x1000;
	private const uint TokenQuery = 0x0008;
	private const int TokenIntegrityLevel = 25;

	[DllImport("kernel32.dll")]
	private static extern IntPtr GetCurrentProcess();

	[DllImport("advapi32.dll", SetLastError = false)]
	private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

	[DllImport("advapi32.dll", SetLastError = false)]
	private static extern bool GetTokenInformation(IntPtr token, int infoClass, IntPtr buffer, int bufferSize, out int returnLength);

	[DllImport("kernel32.dll")]
	private static extern IntPtr LocalAlloc(uint flags, int bytes);

	[DllImport("kernel32.dll")]
	private static extern IntPtr LocalFree(IntPtr memory);

	[DllImport("kernel32.dll")]
	private static extern bool CloseHandle(IntPtr handle);

	public static bool IsLow()
	{
		IntPtr token;
		if (!OpenProcessToken(GetCurrentProcess(), TokenQuery, out token))
		{
			return false;
		}
		try
		{
			int size;
			GetTokenInformation(token, TokenIntegrityLevel, IntPtr.Zero, 0, out size);
			if (size <= 0)
			{
				return false;
			}
			IntPtr buffer = LocalAlloc(0x40, size);
			if (buffer == IntPtr.Zero)
			{
				return false;
			}
			try
			{
				int written;
				if (!GetTokenInformation(token, TokenIntegrityLevel, buffer, size, out written))
				{
					return false;
				}
				IntPtr sid = Marshal.ReadIntPtr(buffer);
				int count = Marshal.ReadByte(sid, 1);
				int rid = Marshal.ReadInt32(sid, 8 + 4 * (count - 1));
				return rid <= 0x1000;
			}
			finally
			{
				LocalFree(buffer);
			}
		}
		finally
		{
			CloseHandle(token);
		}
	}
}
