using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Windows.Media;
using System.Windows.Media.Imaging;

/// <summary>
/// 像素小狗（广西土猎黄狗白面）：64×64 的像素帧，嵌在 exe 里（资源名 dog_*.png），显示时最近邻放大不糊。
/// 帧图由 像素帧\生成像素帧.py 画出来；想改样子就改那个脚本重新生成。
/// </summary>
internal static class PixelDog
{
	private static readonly Dictionary<string, BitmapSource> cache = new Dictionary<string, BitmapSource>();
	private static readonly Dictionary<string, byte[]> pixels = new Dictionary<string, byte[]>();

	public static BitmapSource Frame(string name)
	{
		BitmapSource hit;
		if (cache.TryGetValue(name, out hit))
		{
			return hit;
		}
		BitmapImage img = new BitmapImage();
		using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("dog_" + name + ".png"))
		{
			img.BeginInit();
			img.CacheOption = BitmapCacheOption.OnLoad;
			img.StreamSource = s;
			img.EndInit();
		}
		FormatConvertedBitmap bmp = new FormatConvertedBitmap(img, PixelFormats.Bgra32, null, 0.0);
		bmp.Freeze();
		byte[] data = new byte[bmp.PixelWidth * bmp.PixelHeight * 4];
		bmp.CopyPixels(data, bmp.PixelWidth * 4, 0);
		cache[name] = bmp;
		pixels[name] = data;
		return bmp;
	}

	/// <summary>这一帧的像素（命中测试用：透明处鼠标穿透）。</summary>
	public static byte[] Pixels(string name)
	{
		Frame(name);
		return pixels[name];
	}
}
