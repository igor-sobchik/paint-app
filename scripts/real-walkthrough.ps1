# Drives the built PaintApp with real OS input through the drawing features and photographs it.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  public static string Title(IntPtr h) { var sb = new StringBuilder(256); GetWindowText(h, sb, 256); return sb.ToString(); }
}
"@
function Find-Window([string]$part) {
  $script:found = [IntPtr]::Zero
  [W]::EnumWindows({ param($h, $l) if ([W]::IsWindowVisible($h) -and ([W]::Title($h) -like "*$part*")) { $script:found = $h; return $false }; return $true }, [IntPtr]::Zero) | Out-Null
  return $script:found
}
function Key([byte]$vk, [bool]$down) { [W]::keybd_event($vk, 0, $(if ($down) { 0 } else { 2 }), [UIntPtr]::Zero) }
function Press([byte[]]$vks) { foreach ($k in $vks) { Key $k $true; Start-Sleep -Milliseconds 30 }; [array]::Reverse($vks); foreach ($k in $vks) { Key $k $false; Start-Sleep -Milliseconds 30 }; Start-Sleep -Milliseconds 150 }
function Drag([int]$x1, [int]$y1, [int]$x2, [int]$y2) {
  [W]::SetCursorPos($x1, $y1) | Out-Null; Start-Sleep -Milliseconds 80
  [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
  for ($i = 1; $i -le 15; $i++) { [W]::SetCursorPos([int]($x1 + ($x2 - $x1) * $i / 15), [int]($y1 + ($y2 - $y1) * $i / 15)) | Out-Null; Start-Sleep -Milliseconds 15 }
  [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 250
}
function Click([int]$x, [int]$y) { [W]::SetCursorPos($x, $y) | Out-Null; Start-Sleep -Milliseconds 80; [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40; [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 250 }
function TypeText([string]$t) { foreach ($c in $t.ToCharArray()) { $vk = [byte][char]::ToUpper($c); if ($c -eq ' ') { $vk = 0x20 }; if ([char]::IsUpper($c)) { Key 0x10 $true }; Press @($vk); if ([char]::IsUpper($c)) { Key 0x10 $false } } }
function Shot([string]$path) {
  $r = New-Object W+RECT; [W]::GetWindowRect($win, [ref]$r) | Out-Null
  $bmp = New-Object System.Drawing.Bitmap(($r.R - $r.L), ($r.B - $r.T))
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($r.L, $r.T, 0, 0, $bmp.Size); $g.Dispose()
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
}
$out = $args[0]
$win = Find-Window 'PaintApp'
if ($win -eq [IntPtr]::Zero) { throw 'PaintApp window not found' }
[W]::ShowWindow($win, 3) | Out-Null   # maximise for a predictable canvas area
[W]::SetForegroundWindow($win) | Out-Null
Start-Sleep -Milliseconds 800
$r = New-Object W+RECT; [W]::GetWindowRect($win, [ref]$r) | Out-Null
Write-Output "window rect: $($r.L),$($r.T) - $($r.R),$($r.B)  title: $([W]::Title($win))"
# Canvas area (maximised): leave room for the toolbars on top, the tool strip left and the side panel right.
$cx = $r.L + 220; $cy = $r.T + 260
Press @(0x1B)                                   # Esc: clear anything
# Brush: B, red from the palette is not reachable blind; default colour is fine. Draw a stroke.
Press @(0x42); Drag ($cx + 40) ($cy + 40) ($cx + 420) ($cy + 160)
# Shape: U, draw a rectangle.
Press @(0x55); Drag ($cx + 60) ($cy + 220) ($cx + 360) ($cy + 420)
# Arrow: A.
Press @(0x41); Drag ($cx + 450) ($cy + 60) ($cx + 750) ($cy + 240)
# Text: T, click, type, Ctrl+Enter.
Press @(0x54); Click ($cx + 460) ($cy + 320); Start-Sleep -Milliseconds 400
TypeText 'Real input'; Press @(0x11, 0x0D)
# Undo twice, redo once (text stays? undo removes text, then arrow; redo brings the arrow back).
Press @(0x11, 0x5A); Press @(0x11, 0x5A); Press @(0x11, 0x59)
# Select tool: V, click the rectangle edge and move it with the arrow keys.
Press @(0x56); Click ($cx + 60) ($cy + 320); Press @(0x27); Press @(0x27); Press @(0x28)
# Rectangle select: M, drag across the stroke so it is cut, then move the piece.
Press @(0x4D); Drag ($cx + 200) ($cy + 10) ($cx + 500) ($cy + 200); Drag ($cx + 350) ($cy + 100) ($cx + 350) ($cy + 520)
# Zoom in / out with the keyboard, fit.
Press @(0x11, 0xBB); Press @(0x11, 0xBD); Press @(0x11, 0x30)
Start-Sleep -Milliseconds 600
Shot $out
Write-Output "title after: $([W]::Title($win))"
Write-Output 'WALKTHROUGH-DONE'
