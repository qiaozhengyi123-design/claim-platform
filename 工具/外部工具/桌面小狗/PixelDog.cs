using System.Collections.Generic;
using System.Windows.Media;
using System.Windows.Media.Imaging;

/// <summary>
/// 像素小狗（广西土猎黄狗白面）：24×24 的格子画，按倍数放大成位图。
/// 画稿在仓库外维护时用 art.py 生成本文件；这里直接改字符也行：. 透明 o 描边 y 黄 d 深黄 w 白 k 黑 p 粉。
/// </summary>
internal static class PixelDog
{
	public const int Size = 24;

	private static readonly Dictionary<string, string[]> Frames = new Dictionary<string, string[]>
	{
		{ "sit_a", new string[] {
			"........................",
			".....o............o.....",
			".....oo..........oo.....",
			".....odo........odo.....",
			".....oddo......oddo.....",
			"....oyyyooooooooyyyo....",
			"....oyyyyyyyyyyyyyyo....",
			"...oyyyyyywwwwyyyyyyo...",
			"...oyykyywwwwwwyykyyo...",
			"...oyyyywwwwwwwwyyyyo...",
			"...oywwwwwwkkwwwwwwyo...",
			"....owwwwwwwwwwwwwwo....",
			"....owwwwwwppwwwwwwo....",
			".....oowwwwwwwwwwoo.....",
			".....oyyyywwwwyyyyo.oo..",
			"....oyyyyywwwwyyyyyoyyo.",
			"....oyyyyywwwwyyyyyoyo..",
			"...oyyyyyywwwwyyyyoyo...",
			"...oyyyyywwwwwwyyyooo...",
			"...oyyoyyywwwwyyyoyyo...",
			"...oyyoyywwwwwwyyoyyo...",
			"...owwoywwwwwwwwyowwo...",
			"...oooooooooooooooooo...",
			"........................"
		} },
		{ "sit_b", new string[] {
			"........................",
			".....o............o.....",
			".....oo..........oo.....",
			".....odo........odo.....",
			".....oddo......oddo.....",
			"....oyyyooooooooyyyo....",
			"....oyyyyyyyyyyyyyyo....",
			"...oyyyyyywwwwyyyyyyo...",
			"...oyykyywwwwwwyykyyo...",
			"...oyyyywwwwwwwwyyyyo...",
			"...oywwwwwwkkwwwwwwyo...",
			"....owwwwwwwwwwwwwwo....",
			"....owwwwwwppwwwwwwo.oo.",
			".....oowwwwwwwwwwoo.oyo.",
			".....oyyyywwwwyyyyooyo..",
			"....oyyyyywwwwyyyyoyo...",
			"....oyyyyywwwwyyyyoo....",
			"...oyyyyyywwwwyyyyyyo...",
			"...oyyyyywwwwwwyyyyyo...",
			"...oyyoyyywwwwyyyoyyo...",
			"...oyyoyywwwwwwyyoyyo...",
			"...owwoywwwwwwwwyowwo...",
			"...oooooooooooooooooo...",
			"........................"
		} },
		{ "front", new string[] {
			"........................",
			".....o............o.....",
			".....oo..........oo.....",
			".....odo........odo.....",
			".....oddo......oddo.....",
			"....oyyyooooooooyyyo....",
			"....oyyyyyyyyyyyyyyo....",
			"...oyyyyyywwwwyyyyyyo...",
			"...oyykyywwwwwwyykyyo...",
			"...oyyyywwwwwwwwyyyyo...",
			"...oywwwwwwkkwwwwwwyo...",
			"....owwwwwwwwwwwwwwo....",
			"....owwwwwwppwwwwwwo....",
			".....oowwwwwwwwwwoooo...",
			"....oyyyyywwwwyyyyyoyo..",
			"...oyyyyyywwwwyyyyyyoyo.",
			"...oyyyyyywwwwyyyyyyooo.",
			"...oyyyyyyywwyyyyyyyo...",
			"...oyyoooyyyyyyoooyyo...",
			"...oyyo..oyyyyo..oyyo...",
			"...oyyo..oyyyyo..oyyo...",
			"...owwo..owwwwo..owwo...",
			"...oooo..oooooo..oooo...",
			"........................"
		} },
		{ "back", new string[] {
			"........................",
			".....o............o.....",
			".....oo..........oo.....",
			".....odo........odo.....",
			".....oddo......oddo.....",
			"....oyyyooooooooyyyo....",
			"....oyyyyyyyyyyyyyyo....",
			"...oyyyyyyyyyyyyyyyyo...",
			"...oyyyyyy.oo.yyyyyyo...",
			"...oyyyyyyowwoyyyyyyo...",
			"...oyyyyyyoddoyyyyyyo...",
			"....oyyyyyoddoyyyyyo....",
			".....ooyyyoddoyyyoo.....",
			"....oyyyyy.oo.yyyyyo....",
			"...oyyyyyyyyyyyyyyyyo...",
			"...oyyyyyyyyyyyyyyyyo...",
			"...oyyyyyyyyyyyyyyyyo...",
			"...oyyyyyyyyyyyyyyyyo...",
			"...oyyoooyyyyyyoooyyo...",
			"...oyyo..oyyyyo..oyyo...",
			"...oyyo..oyyyyo..oyyo...",
			"...owwo..owwwwo..owwo...",
			"...oooo..oooooo..oooo...",
			"........................"
		} },
		{ "side_r", new string[] {
			"........................",
			"................o.......",
			"...............odo......",
			"...............oddo.....",
			"..............oyyyyo....",
			".............oyyyyyyo...",
			".............oyyykyywo..",
			".............oyyyywwwwk.",
			".............oywwwwwwwo.",
			"..............owwwwwppo.",
			"...oo.........oowwwwoo..",
			"..oyyo.......oyyywwo....",
			"...oyyo.....oyyyyyyo....",
			"....oyoooooooyyyyywo....",
			".....oyyyyyyyyyyyyyo....",
			"....oyyyyyyyyyyyyyyo....",
			"....oyyyyyyyyyyyywwo....",
			"....oyyyyyyyyyyyywwo....",
			"....oyyoooooooooyyyo....",
			"....oyyo.......oyyyo....",
			"....oyyo.......oyyo.....",
			"....owwo.......owwo.....",
			"....oooo.......oooo.....",
			"........................"
		} },
		{ "side_l", new string[] {
			"........................",
			".......o................",
			"......odo...............",
			".....oddo...............",
			"....oyyyyo..............",
			"...oyyyyyyo.............",
			"..owyykyyyo.............",
			".kwwwwyyyyo.............",
			".owwwwwwwyo.............",
			".oppwwwwwo..............",
			"..oowwwwoo.........oo...",
			"....owwyyyo.......oyyo..",
			"....oyyyyyyo.....oyyo...",
			"....owyyyyyoooooooyo....",
			"....oyyyyyyyyyyyyyo.....",
			"....oyyyyyyyyyyyyyyo....",
			"....owwyyyyyyyyyyyyo....",
			"....owwyyyyyyyyyyyyo....",
			"....oyyyoooooooooyyo....",
			"....oyyyo.......oyyo....",
			".....oyyo.......oyyo....",
			".....owwo.......owwo....",
			".....oooo.......oooo....",
			"........................"
		} },
		{ "hind_a", new string[] {
			"........................",
			".....o............o.....",
			".....oo..........oo.....",
			".....odo........odo.....",
			".....oddo......oddo.....",
			"....oyyyooooooooyyyo....",
			"....oyyyyyyyyyyyyyyo....",
			"...oyyyyyywwwwyyyyyyo...",
			"...oyykyywwwwwwyykyyo...",
			"...oyyyywwwwwwwwyyyyo...",
			"...oywwwwwwkkwwwwwwyo...",
			"....owwwwwwwwwwwwwwo....",
			"....owwwwwwppwwwwwwo....",
			"..oooowwwwwwwwwwwwoooo..",
			".oyyyowyyywwwwyyywoyyyo.",
			".owwwoyyyywwwwyyyyooowo.",
			"..ooooyyyywwwwyyyyoyyo..",
			".....oyyyywwwwyyyyoyo...",
			".....oyyyyywwyyyyoyo....",
			".....oyyyyyyyyyyyoo.....",
			".....oyyoyyyyyyoyyo.....",
			".....oyyooyyyyooyyo.....",
			".....owwo.owwo.owwo.....",
			".....oooo.oooo.oooo....."
		} },
		{ "hind_b", new string[] {
			"........................",
			".....o............o.....",
			".....oo..........oo.....",
			".....odo........odo.....",
			".....oddo......oddo.....",
			"....oyyyooooooooyyyo....",
			"....oyyyyyyyyyyyyyyo....",
			"...oyyyyyywwwwyyyyyyo...",
			"...oyykyywwwwwwyykyyo...",
			"...oyyyywwwwwwwwyyyyo...",
			"...oywwwwwwkkwwwwwwyo...",
			"....owwwwwwwwwwwwwwo....",
			"....owwwwwwppwwwwwwo....",
			"..oooowwwwwwwwwwwwoooo..",
			".oyyyowyyywwwwyyywoyyyo.",
			".owwwoyyyywwwwyyyoowwwo.",
			"..ooooyyyywwwwyyyoyooo..",
			".....oyyyywwwwyyyyoyo...",
			".....oyyyyywwyyyyyooyo..",
			".....oyyyyyyyyyyyyo.oo..",
			".....oyyoyyyyyyoyyo.....",
			".....oyyooyyyyooyyo.....",
			".....owwo.owwo.owwo.....",
			".....oooo.oooo.oooo....."
		} },
	};

	private static readonly Dictionary<string, BitmapSource> cache = new Dictionary<string, BitmapSource>();
	private static readonly Dictionary<string, byte[]> pixels = new Dictionary<string, byte[]>();

	private static Color Pick(char c)
	{
		switch (c)
		{
		case 'o': return Color.FromRgb(90, 56, 24);
		case 'y': return Color.FromRgb(233, 169, 63);
		case 'd': return Color.FromRgb(196, 128, 40);
		case 'w': return Color.FromRgb(255, 246, 232);
		case 'k': return Color.FromRgb(34, 30, 28);
		case 'p': return Color.FromRgb(242, 124, 138);
		default: return Colors.Transparent;
		}
	}

	/// <summary>取一帧位图（放大 scale 倍，最近邻，不糊）。</summary>
	public static BitmapSource Frame(string name, int scale)
	{
		BitmapSource hit;
		if (cache.TryGetValue(name, out hit))
		{
			return hit;
		}
		string[] grid = Frames[name];
		int w = Size * scale;
		byte[] data = new byte[w * w * 4];
		for (int y = 0; y < Size; y++)
		{
			for (int x = 0; x < Size; x++)
			{
				Color c = Pick(grid[y][x]);
				if (c.A == 0)
				{
					continue;
				}
				for (int dy = 0; dy < scale; dy++)
				{
					for (int dx = 0; dx < scale; dx++)
					{
						int i = ((y * scale + dy) * w + (x * scale + dx)) * 4;
						data[i] = c.B;
						data[i + 1] = c.G;
						data[i + 2] = c.R;
						data[i + 3] = 255;
					}
				}
			}
		}
		BitmapSource bmp = BitmapSource.Create(w, w, 96.0, 96.0, PixelFormats.Bgra32, null, data, w * 4);
		bmp.Freeze();
		cache[name] = bmp;
		pixels[name] = data;
		return bmp;
	}

	/// <summary>这一帧的像素（命中测试用：透明处鼠标穿透）。</summary>
	public static byte[] Pixels(string name, int scale)
	{
		Frame(name, scale);
		return pixels[name];
	}
}
