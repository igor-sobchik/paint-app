// PaintApp's screen capture helper (Windows). Compiled on the user's machine with the C# compiler
// that ships with Windows (csc.exe, .NET Framework 4), started once, kept running, and asked over
// stdin to copy every screen at full resolution:
//   "capture <folder>"  ->  {"ok":true,"ms":42,"screens":[{"file":"...","x":0,"y":0,"w":3840,"h":2160,"primary":true}]}
//   "ping"              ->  "pong"
//   "activate <hwnd>"   ->  {"ok":true}  gives that window (the region overlay) the keyboard focus
//                           even when PaintApp is not the foreground program, without raising any
//                           other PaintApp window (Electron's app.focus raised the main window)
// Screens are copied in parallel with GDI (what PrintScreen does), written as 24-bit BMP files.
// Coordinates are physical pixels (the process is per-monitor DPI aware).

using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

static class PaintCapture
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint attach, uint to, bool on);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);

    /** Foreground for one window: join the input of the foreground thread for a moment (the usual way past Windows' focus-stealing rule). */
    static string Activate(IntPtr h)
    {
        if (!IsWindow(h)) return "{\"ok\":false,\"error\":\"no such window\"}";
        IntPtr fg = GetForegroundWindow();
        if (fg == h) return "{\"ok\":true}";
        uint me = GetCurrentThreadId();
        uint fgThread = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, IntPtr.Zero);
        uint target = GetWindowThreadProcessId(h, IntPtr.Zero);
        bool a = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
        bool b = target != 0 && target != me && target != fgThread && AttachThreadInput(me, target, true);
        bool ok = SetForegroundWindow(h);
        BringWindowToTop(h);
        if (b) AttachThreadInput(me, target, false);
        if (a) AttachThreadInput(me, fgThread, false);
        return "{\"ok\":" + (ok ? "true" : "false") + "}";
    }

    static string Esc(string s)
    {
        var b = new StringBuilder();
        foreach (var c in s)
        {
            if (c == '\\' || c == '"') b.Append('\\').Append(c);
            else if (c < 32) b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        }
        return b.ToString();
    }

    static string Capture(string folder)
    {
        var started = DateTime.UtcNow;
        Directory.CreateDirectory(folder);
        var screens = Screen.AllScreens;
        var parts = new string[screens.Length];
        Parallel.For(0, screens.Length, i =>
        {
            var s = screens[i];
            var r = s.Bounds;
            var file = Path.Combine(folder, "screen-" + i + "-" + DateTime.UtcNow.Ticks + ".bmp");
            var sw = System.Diagnostics.Stopwatch.StartNew();
            long copyMs, saveMs;
            using (var bmp = new Bitmap(r.Width, r.Height, PixelFormat.Format24bppRgb))
            {
                using (var g = Graphics.FromImage(bmp))
                {
                    g.CopyFromScreen(r.X, r.Y, 0, 0, r.Size, CopyPixelOperation.SourceCopy);
                }
                copyMs = sw.ElapsedMilliseconds;
                bmp.Save(file, ImageFormat.Bmp);
                saveMs = sw.ElapsedMilliseconds - copyMs;
            }
            parts[i] = "{\"file\":\"" + Esc(file) + "\",\"x\":" + r.X + ",\"y\":" + r.Y + ",\"w\":" + r.Width + ",\"h\":" + r.Height + ",\"primary\":" + (s.Primary ? "true" : "false") + ",\"name\":\"" + Esc(s.DeviceName) + "\",\"copyMs\":" + copyMs + ",\"saveMs\":" + saveMs + "}";
        });
        var ms = (int)(DateTime.UtcNow - started).TotalMilliseconds;
        return "{\"ok\":true,\"ms\":" + ms + ",\"screens\":[" + string.Join(",", parts) + "]}";
    }

    static int Main()
    {
        try
        {
            // Per-monitor v2; older Windows: system aware.
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware();
        }
        catch
        {
            try { SetProcessDPIAware(); } catch { }
        }
        var stdout = new StreamWriter(Console.OpenStandardOutput()) { AutoFlush = true };
        string line;
        while ((line = Console.ReadLine()) != null)
        {
            line = line.Trim();
            if (line.Length == 0) continue;
            if (line == "ping") { stdout.WriteLine("pong"); continue; }
            if (line == "quit") break;
            if (line.StartsWith("activate "))
            {
                long hwnd;
                stdout.WriteLine(long.TryParse(line.Substring(9).Trim(), out hwnd) ? Activate(new IntPtr(hwnd)) : "{\"ok\":false,\"error\":\"bad window\"}");
                continue;
            }
            if (line.StartsWith("capture "))
            {
                try { stdout.WriteLine(Capture(line.Substring(8).Trim())); }
                catch (Exception e) { stdout.WriteLine("{\"ok\":false,\"error\":\"" + Esc(e.Message) + "\"}"); }
                continue;
            }
            stdout.WriteLine("{\"ok\":false,\"error\":\"unknown command\"}");
        }
        return 0;
    }
}
