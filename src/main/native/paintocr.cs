// PaintApp's text recognition helper (Windows). Compiled on the user's machine with the C# compiler
// that ships with Windows (csc.exe, .NET Framework 4), started on first use, kept running, and asked
// over stdin (one request per line, one JSON answer per line):
//   "ping"                    ->  "pong"
//   "engines"                 ->  {"ok":true,"engines":["snipping","windows"],"languages":["en-US","ru"]}
//   "ocr <engine> <file>"     ->  {"ok":true,"engine":"snipping","ms":120,"w":800,"h":600,"lines":[
//                                   {"text":"Hello world","box":[x1,y1,x2,y2,x3,y3,x4,y4],
//                                    "words":[{"text":"Hello","box":[...],"conf":0.98}, ...]}, ...]}
//   <engine> is auto (Snipping Tool's engine when present, else Windows OCR), snipping or windows.
//   Boxes are the four corners (top-left, top-right, bottom-right, bottom-left) in image pixels.
//
// Two engines:
//   snipping  The engine of the Windows Snipping Tool ("Text actions"): oneocr.dll, its model and
//             onnxruntime.dll inside the Snipping Tool package. Much better on screen text, finds the
//             languages by itself. Not a documented API: when it is missing or fails, "auto" falls back.
//   windows   Windows.Media.Ocr, the documented WinRT OCR. Uses the OCR languages installed in Windows
//             (one per pass: every installed language is tried and the most confident result is kept).

using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

class OcrWord { public string Text; public float[] Box; public float Conf; }
class OcrLine { public string Text; public float[] Box; public List<OcrWord> Words = new List<OcrWord>(); }

static class Json
{
    public static string Esc(string s)
    {
        var b = new StringBuilder();
        foreach (var c in s ?? "")
        {
            if (c == '\\' || c == '"') b.Append('\\').Append(c);
            else if (c < 32) b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        }
        return b.ToString();
    }

    public static string Box(float[] b)
    {
        return "[" + string.Join(",", b.Select(v => Math.Round(v, 1).ToString(System.Globalization.CultureInfo.InvariantCulture))) + "]";
    }

    public static string Num(double v)
    {
        return Math.Round(v, 3).ToString(System.Globalization.CultureInfo.InvariantCulture);
    }
}

/** Pixels of an image file as 32-bit BGRA rows. */
class Pixels
{
    public int W, H, Stride;
    public byte[] Data;

    public static Pixels Load(string file)
    {
        using (var src = new Bitmap(file))
        using (var bmp = new Bitmap(src.Width, src.Height, PixelFormat.Format32bppArgb))
        {
            using (var g = Graphics.FromImage(bmp))
            {
                // Transparent parts read as white (text on a transparent canvas is usually dark).
                g.Clear(Color.White);
                g.DrawImage(src, 0, 0, src.Width, src.Height);
            }
            var data = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try
            {
                var p = new Pixels { W = bmp.Width, H = bmp.Height, Stride = bmp.Width * 4 };
                p.Data = new byte[p.Stride * p.H];
                for (int y = 0; y < p.H; y++)
                    Marshal.Copy(data.Scan0 + y * data.Stride, p.Data, y * p.Stride, p.Stride);
                return p;
            }
            finally { bmp.UnlockBits(data); }
        }
    }
}

/** The Snipping Tool engine (oneocr.dll). */
static class SnippingOcr
{
    [StructLayout(LayoutKind.Sequential)]
    struct Img { public int Type; public int Cols; public int Rows; public int Unk; public long Step; public IntPtr Data; }

    [StructLayout(LayoutKind.Sequential)]
    struct BBox { public float X1, Y1, X2, Y2, X3, Y3, X4, Y4; }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool SetDllDirectory(string dir);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr LoadLibrary(string file);

    [DllImport("oneocr.dll")] static extern long CreateOcrInitOptions(out IntPtr ctx);
    [DllImport("oneocr.dll")] static extern long OcrInitOptionsSetUseModelDelayLoad(IntPtr ctx, byte flag);
    [DllImport("oneocr.dll")] static extern long CreateOcrPipeline(byte[] modelPath, byte[] key, IntPtr ctx, out IntPtr pipeline);
    [DllImport("oneocr.dll")] static extern long CreateOcrProcessOptions(out IntPtr opt);
    [DllImport("oneocr.dll")] static extern long OcrProcessOptionsSetMaxRecognitionLineCount(IntPtr opt, long count);
    [DllImport("oneocr.dll")] static extern long RunOcrPipeline(IntPtr pipeline, ref Img img, IntPtr opt, out IntPtr result);
    [DllImport("oneocr.dll")] static extern long GetOcrLineCount(IntPtr result, out long count);
    [DllImport("oneocr.dll")] static extern long GetOcrLine(IntPtr result, long index, out IntPtr line);
    [DllImport("oneocr.dll")] static extern long GetOcrLineContent(IntPtr line, out IntPtr text);
    [DllImport("oneocr.dll")] static extern long GetOcrLineBoundingBox(IntPtr line, out IntPtr box);
    [DllImport("oneocr.dll")] static extern long GetOcrLineWordCount(IntPtr line, out long count);
    [DllImport("oneocr.dll")] static extern long GetOcrWord(IntPtr line, long index, out IntPtr word);
    [DllImport("oneocr.dll")] static extern long GetOcrWordContent(IntPtr word, out IntPtr text);
    [DllImport("oneocr.dll")] static extern long GetOcrWordBoundingBox(IntPtr word, out IntPtr box);
    [DllImport("oneocr.dll")] static extern long GetOcrWordConfidence(IntPtr word, out float conf);
    [DllImport("oneocr.dll")] static extern long ReleaseOcrResult(IntPtr result);

    // The key the model file is opened with (the same one the Snipping Tool passes).
    const string Key = "kj)TGtrK>f]b[Piow.gU+nC@s\"\"\"\"\"\"4";

    static IntPtr pipeline = IntPtr.Zero, options = IntPtr.Zero;
    static string failure;
    public static string Folder;

    static byte[] Utf8z(string s) { return Encoding.UTF8.GetBytes(s + "\0"); }

    static string Utf8(IntPtr p)
    {
        if (p == IntPtr.Zero) return "";
        int n = 0;
        while (Marshal.ReadByte(p, n) != 0) n++;
        var b = new byte[n];
        Marshal.Copy(p, b, 0, n);
        return Encoding.UTF8.GetString(b);
    }

    static float[] ReadBox(IntPtr p)
    {
        if (p == IntPtr.Zero) return new float[8];
        var b = (BBox)Marshal.PtrToStructure(p, typeof(BBox));
        return new[] { b.X1, b.Y1, b.X2, b.Y2, b.X3, b.Y3, b.X4, b.Y4 };
    }

    /** The Snipping Tool folder holding oneocr.dll, oneocr.onemodel and onnxruntime.dll; null when not installed. */
    static string FindFolder()
    {
        var env = Environment.GetEnvironmentVariable("PA_ONEOCR_DIR");
        if (!string.IsNullOrEmpty(env)) return HasFiles(env) ? env : null;
        try
        {
            var pm = new Windows.Management.Deployment.PackageManager();
            foreach (var pkg in pm.FindPackagesForUser("", "Microsoft.ScreenSketch_8wekyb3d8bbwe"))
            {
                string root = pkg.InstalledLocation.Path;
                foreach (var sub in new[] { "SnippingTool", "SnippingTool\\SnippingTool.Vision.Interop", "" })
                {
                    var dir = Path.Combine(root, sub);
                    if (HasFiles(dir)) return dir;
                }
            }
        }
        catch (Exception e) { Console.Error.WriteLine("package lookup: " + e.Message); }
        return null;
    }

    /** Where the engine files are copied to (Windows refuses to load DLLs from the package folder). */
    public static string CacheDir;

    static readonly string[] Files = { "oneocr.dll", "oneocr.onemodel", "onnxruntime.dll" };

    /** Copies the engine out of the package once per Snipping Tool version (the version is in the package path). */
    static string CopyOut(string dir)
    {
        if (string.IsNullOrEmpty(CacheDir)) return dir;
        string tag;
        using (var sha = System.Security.Cryptography.SHA1.Create())
            tag = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(dir.ToLowerInvariant()))).Replace("-", "").Substring(0, 10);
        var dest = Path.Combine(CacheDir, "oneocr-" + tag);
        if (HasFiles(dest)) return dest;
        var tmp = dest + "-" + System.Diagnostics.Process.GetCurrentProcess().Id;
        Directory.CreateDirectory(tmp);
        foreach (var f in Files) File.Copy(Path.Combine(dir, f), Path.Combine(tmp, f), true);
        try { Directory.Move(tmp, dest); }
        catch
        {
            // Another copy of the helper got there first: use theirs.
            try { Directory.Delete(tmp, true); } catch { }
            if (!HasFiles(dest)) throw;
        }
        // Copies of earlier Snipping Tool versions are no longer needed (~110 MB each).
        foreach (var old in Directory.GetDirectories(CacheDir, "oneocr-*"))
            if (!string.Equals(old, dest, StringComparison.OrdinalIgnoreCase))
                try { Directory.Delete(old, true); } catch { }
        return dest;
    }

    static bool HasFiles(string dir)
    {
        return File.Exists(Path.Combine(dir, "oneocr.dll")) && File.Exists(Path.Combine(dir, "oneocr.onemodel")) && File.Exists(Path.Combine(dir, "onnxruntime.dll"));
    }

    public static bool Available { get { return Init(); } }

    static bool Init()
    {
        if (pipeline != IntPtr.Zero) return true;
        if (failure != null) return false;
        try
        {
            var found = FindFolder();
            if (found == null) throw new Exception("Snipping Tool OCR not installed");
            Folder = CopyOut(found);
            SetDllDirectory(Folder);
            if (LoadLibrary(Path.Combine(Folder, "onnxruntime.dll")) == IntPtr.Zero) throw new Exception("onnxruntime.dll: error " + Marshal.GetLastWin32Error());
            if (LoadLibrary(Path.Combine(Folder, "oneocr.dll")) == IntPtr.Zero) throw new Exception("oneocr.dll: error " + Marshal.GetLastWin32Error());
            IntPtr init;
            Check(CreateOcrInitOptions(out init), "CreateOcrInitOptions");
            Check(OcrInitOptionsSetUseModelDelayLoad(init, 0), "SetUseModelDelayLoad");
            Check(CreateOcrPipeline(Utf8z(Path.Combine(Folder, "oneocr.onemodel")), Utf8z(Key), init, out pipeline), "CreateOcrPipeline");
            Check(CreateOcrProcessOptions(out options), "CreateOcrProcessOptions");
            Check(OcrProcessOptionsSetMaxRecognitionLineCount(options, 1000), "SetMaxRecognitionLineCount");
            return true;
        }
        catch (Exception e)
        {
            failure = e.Message;
            pipeline = IntPtr.Zero;
            Console.Error.WriteLine("snipping engine: " + e.Message);
            return false;
        }
    }

    public static string Failure { get { return failure; } }

    static void Check(long r, string what) { if (r != 0) throw new Exception(what + " returned " + r); }

    public static List<OcrLine> Run(Pixels px)
    {
        if (!Init()) throw new Exception(failure);
        var handle = GCHandle.Alloc(px.Data, GCHandleType.Pinned);
        IntPtr result = IntPtr.Zero;
        try
        {
            var img = new Img { Type = 3, Cols = px.W, Rows = px.H, Unk = 0, Step = px.Stride, Data = handle.AddrOfPinnedObject() };
            Check(RunOcrPipeline(pipeline, ref img, options, out result), "RunOcrPipeline");
            long count;
            Check(GetOcrLineCount(result, out count), "GetOcrLineCount");
            var lines = new List<OcrLine>();
            for (long i = 0; i < count; i++)
            {
                IntPtr line, text, box;
                if (GetOcrLine(result, i, out line) != 0 || line == IntPtr.Zero) continue;
                GetOcrLineContent(line, out text);
                GetOcrLineBoundingBox(line, out box);
                var l = new OcrLine { Text = Utf8(text), Box = ReadBox(box) };
                long wc;
                if (GetOcrLineWordCount(line, out wc) == 0)
                    for (long j = 0; j < wc; j++)
                    {
                        IntPtr word, wt, wb;
                        float conf;
                        if (GetOcrWord(line, j, out word) != 0 || word == IntPtr.Zero) continue;
                        GetOcrWordContent(word, out wt);
                        GetOcrWordBoundingBox(word, out wb);
                        if (GetOcrWordConfidence(word, out conf) != 0) conf = 1;
                        l.Words.Add(new OcrWord { Text = Utf8(wt), Box = ReadBox(wb), Conf = conf });
                    }
                lines.Add(l);
            }
            return lines;
        }
        finally
        {
            if (result != IntPtr.Zero) ReleaseOcrResult(result);
            handle.Free();
        }
    }
}

/** Windows.Media.Ocr, the documented WinRT engine. */
static class WindowsOcr
{
    /** Waits for a WinRT operation (without System.Runtime.WindowsRuntime, which needs the SDK's Windows.winmd to compile). */
    static T Await<T>(Windows.Foundation.IAsyncOperation<T> op)
    {
        using (var done = new System.Threading.ManualResetEventSlim(false))
        {
            op.Completed = (o, s) => done.Set();
            if (op.Status == Windows.Foundation.AsyncStatus.Started) done.Wait(30000);
            if (op.Status == Windows.Foundation.AsyncStatus.Error) throw op.ErrorCode;
            if (op.Status != Windows.Foundation.AsyncStatus.Completed) throw new Exception("Windows OCR: " + op.Status);
            return op.GetResults();
        }
    }

    public static List<string> Languages()
    {
        return Windows.Media.Ocr.OcrEngine.AvailableRecognizerLanguages.Select(l => l.LanguageTag).ToList();
    }

    public static List<OcrLine> Run(Pixels px)
    {
        var langs = Windows.Media.Ocr.OcrEngine.AvailableRecognizerLanguages.ToList();
        if (langs.Count == 0) throw new Exception("no Windows OCR language installed");
        // The engine refuses images larger than MaxImageDimension: scale those down.
        uint max = Windows.Media.Ocr.OcrEngine.MaxImageDimension;
        double scale = 1;
        int w = px.W, h = px.H;
        byte[] data = px.Data;
        if (w > max || h > max)
        {
            scale = Math.Min((double)max / w, (double)max / h);
            w = Math.Max(1, (int)(w * scale));
            h = Math.Max(1, (int)(h * scale));
            data = Resize(px, w, h);
        }
        else if (w < 40 || h < 40) throw new Exception("image too small");
        var bmp = Windows.Graphics.Imaging.SoftwareBitmap.CreateCopyFromBuffer(Windows.Security.Cryptography.CryptographicBuffer.CreateFromByteArray(data), Windows.Graphics.Imaging.BitmapPixelFormat.Bgra8, w, h, Windows.Graphics.Imaging.BitmapAlphaMode.Premultiplied);

        // One language per pass: keep the pass that read the most letters (ties: the user's first language).
        List<OcrLine> best = null;
        int bestScore = -1;
        foreach (var lang in langs)
        {
            var engine = Windows.Media.Ocr.OcrEngine.TryCreateFromLanguage(lang);
            if (engine == null) continue;
            var res = Await(engine.RecognizeAsync(bmp));
            var lines = new List<OcrLine>();
            int score = 0;
            foreach (var line in res.Lines)
            {
                var l = new OcrLine();
                float x1 = float.MaxValue, y1 = float.MaxValue, x2 = float.MinValue, y2 = float.MinValue;
                foreach (var word in line.Words)
                {
                    var r = word.BoundingRect;
                    float a = (float)(r.X / scale), b = (float)(r.Y / scale), c = (float)((r.X + r.Width) / scale), d = (float)((r.Y + r.Height) / scale);
                    l.Words.Add(new OcrWord { Text = word.Text, Box = new[] { a, b, c, b, c, d, a, d }, Conf = 1 });
                    x1 = Math.Min(x1, a); y1 = Math.Min(y1, b); x2 = Math.Max(x2, c); y2 = Math.Max(y2, d);
                    score += word.Text.Count(char.IsLetterOrDigit);
                }
                if (l.Words.Count == 0) continue;
                l.Text = line.Text;
                l.Box = new[] { x1, y1, x2, y1, x2, y2, x1, y2 };
                lines.Add(l);
            }
            if (score > bestScore) { best = lines; bestScore = score; }
        }
        return best ?? new List<OcrLine>();
    }

    static byte[] Resize(Pixels px, int w, int h)
    {
        var handle = GCHandle.Alloc(px.Data, GCHandleType.Pinned);
        try
        {
            using (var src = new Bitmap(px.W, px.H, px.Stride, PixelFormat.Format32bppArgb, handle.AddrOfPinnedObject()))
            using (var dst = new Bitmap(w, h, PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(dst))
                {
                    g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                    g.DrawImage(src, 0, 0, w, h);
                }
                var data = dst.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                try
                {
                    var bytes = new byte[w * 4 * h];
                    for (int y = 0; y < h; y++) Marshal.Copy(data.Scan0 + y * data.Stride, bytes, y * w * 4, w * 4);
                    return bytes;
                }
                finally { dst.UnlockBits(data); }
            }
        }
        finally { handle.Free(); }
    }
}

static class PaintOcr
{
    static string Answer(string engine, Pixels px, List<OcrLine> lines, long ms)
    {
        var b = new StringBuilder();
        b.Append("{\"ok\":true,\"engine\":\"").Append(engine).Append("\",\"ms\":").Append(ms)
            .Append(",\"w\":").Append(px.W).Append(",\"h\":").Append(px.H).Append(",\"lines\":[");
        for (int i = 0; i < lines.Count; i++)
        {
            var l = lines[i];
            if (i > 0) b.Append(',');
            b.Append("{\"text\":\"").Append(Json.Esc(l.Text)).Append("\",\"box\":").Append(Json.Box(l.Box)).Append(",\"words\":[");
            for (int j = 0; j < l.Words.Count; j++)
            {
                var w = l.Words[j];
                if (j > 0) b.Append(',');
                b.Append("{\"text\":\"").Append(Json.Esc(w.Text)).Append("\",\"box\":").Append(Json.Box(w.Box)).Append(",\"conf\":").Append(Json.Num(w.Conf)).Append('}');
            }
            b.Append("]}");
        }
        return b.Append("]}").ToString();
    }

    static string Error(string msg) { return "{\"ok\":false,\"error\":\"" + Json.Esc(msg) + "\"}"; }

    static string Ocr(string engine, string file)
    {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        var px = Pixels.Load(file);
        if (engine == "auto" || engine == "snipping")
        {
            if (SnippingOcr.Available)
            {
                try { return Answer("snipping", px, SnippingOcr.Run(px), sw.ElapsedMilliseconds); }
                catch (Exception e)
                {
                    Console.Error.WriteLine("snipping run: " + e.Message);
                    if (engine == "snipping") return Error(e.Message);
                }
            }
            else if (engine == "snipping") return Error(SnippingOcr.Failure ?? "Snipping Tool OCR not available");
        }
        return Answer("windows", px, WindowsOcr.Run(px), sw.ElapsedMilliseconds);
    }

    static string Engines()
    {
        var list = new List<string>();
        if (SnippingOcr.Available) list.Add("snipping");
        List<string> langs;
        try { langs = WindowsOcr.Languages(); } catch { langs = new List<string>(); }
        if (langs.Count > 0) list.Add("windows");
        return "{\"ok\":true,\"engines\":[" + string.Join(",", list.Select(e => "\"" + e + "\"")) + "],\"languages\":["
            + string.Join(",", langs.Select(l => "\"" + Json.Esc(l) + "\"")) + "]"
            + (SnippingOcr.Failure != null ? ",\"snippingError\":\"" + Json.Esc(SnippingOcr.Failure) + "\"" : "") + "}";
    }

    [STAThread]
    static void Main(string[] args)
    {
        Console.InputEncoding = new UTF8Encoding(false);
        var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        // paintocr.exe [--cache <dir>] [<engine> <file>]: with a file, recognize it once and exit.
        if (args.Length >= 2 && args[0] == "--cache")
        {
            SnippingOcr.CacheDir = args[1];
            args = args.Skip(2).ToArray();
        }
        if (args.Length == 2)
        {
            stdout.WriteLine(Ocr(args[0], args[1]));
            return;
        }
        string line;
        var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        while ((line = stdin.ReadLine()) != null)
        {
            string reply;
            try
            {
                line = line.Trim();
                if (line == "quit") break;
                if (line == "ping") reply = "pong";
                else if (line == "engines") reply = Engines();
                else if (line.StartsWith("ocr "))
                {
                    var rest = line.Substring(4);
                    int sp = rest.IndexOf(' ');
                    reply = sp < 0 ? Error("usage: ocr <engine> <file>") : Ocr(rest.Substring(0, sp), rest.Substring(sp + 1));
                }
                else reply = Error("unknown command");
            }
            catch (Exception e) { reply = Error(e.Message); }
            stdout.WriteLine(reply);
        }
    }
}
