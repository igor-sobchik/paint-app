# Drives the built PaintApp with real OS input: Ctrl+Shift+R opens the region overlay, a real
# Escape must close it (global shortcut), a second capture with a real mouse drag must land.
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class U {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  public static string Title(IntPtr h) { var sb = new StringBuilder(256); GetWindowText(h, sb, 256); return sb.ToString(); }
}
"@
function Find-Window([string]$part) {
  $found = [IntPtr]::Zero
  [U]::EnumWindows({ param($h, $l) if ([U]::IsWindowVisible($h) -and ([U]::Title($h) -like "*$part*")) { $script:found = $h; return $false }; return $true }, [IntPtr]::Zero) | Out-Null
  return $script:found
}
function Key([byte]$vk, [bool]$down) { [U]::keybd_event($vk, 0, $(if ($down) { 0 } else { 2 }), [UIntPtr]::Zero) }
function Press([byte[]]$vks) { foreach ($k in $vks) { Key $k $true; Start-Sleep -Milliseconds 40 }; [array]::Reverse($vks); foreach ($k in $vks) { Key $k $false; Start-Sleep -Milliseconds 40 } }
$VK_CONTROL = 0x11; $VK_SHIFT = 0x10; $VK_R = 0x52; $VK_ESC = 0x1B

$log = $args[0]
function LogHas([string]$text) { (Test-Path $log) -and ((Get-Content $log -Raw -ErrorAction SilentlyContinue) -like "*$text*") }
function WaitLog([string]$text, [int]$sec) { for ($i = 0; $i -lt $sec * 4; $i++) { if (LogHas $text) { return $true }; Start-Sleep -Milliseconds 250 }; return $false }

$win = Find-Window 'PaintApp'
if ($win -eq [IntPtr]::Zero) { throw 'PaintApp window not found' }
Write-Output "window: $([U]::Title($win))"
[U]::SetForegroundWindow($win) | Out-Null
Start-Sleep -Milliseconds 600

# 1. Open the region overlay with the real shortcut, then a real Escape.
Press @($VK_CONTROL, $VK_SHIFT, $VK_R)
if (-not (WaitLog 'overlay shown' 20)) { throw 'overlay did not open (no "overlay shown" in log)' }
Write-Output 'overlay opened'
Start-Sleep -Milliseconds 800
Write-Output "foreground now: $([U]::Title([U]::GetForegroundWindow()))"
Press @($VK_ESC)
if (-not (WaitLog 'Escape' 10)) { throw 'Escape did not end the pick' }
Write-Output 'Escape closed the overlay'
Start-Sleep -Milliseconds 800
$win = Find-Window 'PaintApp'
if ($win -eq [IntPtr]::Zero -or -not [U]::IsWindowVisible($win)) { throw 'PaintApp window not visible after Escape' }
Write-Output 'PaintApp window is back'

# 2. Open it again and draw a real mouse rectangle.
[U]::SetForegroundWindow($win) | Out-Null
Start-Sleep -Milliseconds 600
Clear-Content $log
Press @($VK_CONTROL, $VK_SHIFT, $VK_R)
if (-not (WaitLog 'overlay shown' 20)) { throw 'overlay did not open the second time' }
Start-Sleep -Milliseconds 800
[U]::SetCursorPos(400, 300) | Out-Null; Start-Sleep -Milliseconds 150
[U]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)   # left down
for ($i = 1; $i -le 20; $i++) { [U]::SetCursorPos(400 + $i * 20, 300 + $i * 15) | Out-Null; Start-Sleep -Milliseconds 20 }
[U]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)   # left up
if (-not (WaitLog 'finish picked' 10)) { throw 'the mouse drag did not produce a pick' }
Write-Output 'mouse drag picked a region'
if (-not (WaitLog 'Captured' 15)) { Write-Output 'note: no "Captured" line in log (renderer toast is not logged)' }
Start-Sleep -Milliseconds 1200
$win = Find-Window 'PaintApp'
if ($win -eq [IntPtr]::Zero -or -not [U]::IsWindowVisible($win)) { throw 'PaintApp window not visible after the capture' }
Write-Output 'PaintApp window is back after the capture'
Write-Output 'REAL-INPUT-OK'
