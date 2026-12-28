# Top Control Windows bridge. Reads one JSON command per line on stdin, writes one JSON reply per line.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -AssemblyName UIAutomationClient -ErrorAction SilentlyContinue
Add-Type -AssemblyName UIAutomationTypes -ErrorAction SilentlyContinue

$source = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class TopControlNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT { public uint type; public InputUnion U; }

  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool LockWorkStation();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out int value, int size);
  [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();

  public const uint WM_CLOSE = 0x0010;
  public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
  public const uint KEYEVENTF_KEYUP = 0x0002;
  public const uint KEYEVENTF_UNICODE = 0x0004;

  public static int InputSize() { return Marshal.SizeOf(typeof(INPUT)); }

  static INPUT MouseInput(uint flags, uint data) {
    INPUT i = new INPUT();
    i.type = 0;
    i.U.mi.dwFlags = flags;
    i.U.mi.mouseData = data;
    return i;
  }

  static INPUT KeyInput(ushort vk, ushort scan, uint flags) {
    INPUT i = new INPUT();
    i.type = 1;
    i.U.ki.wVk = vk;
    i.U.ki.wScan = scan;
    i.U.ki.dwFlags = flags;
    return i;
  }

  public static void Mouse(uint flags, uint data) {
    INPUT[] arr = new INPUT[] { MouseInput(flags, data) };
    uint sent = SendInput(1, arr, InputSize());
    if (sent != 1) mouse_event(flags, 0, 0, data, UIntPtr.Zero);
  }

  public static void Click(string button) {
    if (button == "right") { Mouse(0x0008, 0); Mouse(0x0010, 0); }
    else if (button == "middle") { Mouse(0x0020, 0); Mouse(0x0040, 0); }
    else { Mouse(0x0002, 0); Mouse(0x0004, 0); }
  }

  public static void ClickAt(int x, int y, string mode) {
    SetCursorPos(x, y);
    Thread.Sleep(25);
    if (mode == "right") {
      Click("right");
    } else if (mode == "double") {
      Click("left");
      Thread.Sleep(45);
      Click("left");
    } else {
      Click("left");
    }
  }

  public static void MoveBy(int dx, int dy) {
    POINT p;
    GetCursorPos(out p);
    SetCursorPos(p.X + dx, p.Y + dy);
  }

  public static void Scroll(int wheel) {
    Mouse(0x0800, unchecked((uint)wheel));
  }

  static bool IsExtended(ushort vk) {
    switch (vk) {
      case 0x21: case 0x22: case 0x23: case 0x24:
      case 0x25: case 0x26: case 0x27: case 0x28:
      case 0x2C: case 0x2D: case 0x2E: case 0x5B: case 0x5C:
      case 0xA3: case 0xA5:
      case 0xAD: case 0xAE: case 0xAF:
      case 0xB0: case 0xB1: case 0xB2: case 0xB3:
        return true;
    }
    return false;
  }

  public static void KeyDown(ushort vk) {
    uint f = IsExtended(vk) ? KEYEVENTF_EXTENDEDKEY : 0;
    INPUT[] arr = new INPUT[] { KeyInput(vk, 0, f) };
    if (SendInput(1, arr, InputSize()) != 1) keybd_event((byte)vk, 0, f, UIntPtr.Zero);
  }

  public static void KeyUp(ushort vk) {
    uint f = KEYEVENTF_KEYUP | (IsExtended(vk) ? KEYEVENTF_EXTENDEDKEY : 0);
    INPUT[] arr = new INPUT[] { KeyInput(vk, 0, f) };
    if (SendInput(1, arr, InputSize()) != 1) keybd_event((byte)vk, 0, f, UIntPtr.Zero);
  }

  public static void Tap(ushort vk) {
    KeyDown(vk);
    KeyUp(vk);
  }

  public static void Chord(ushort[] mods, ushort vk) {
    foreach (ushort m in mods) KeyDown(m);
    Tap(vk);
    for (int i = mods.Length - 1; i >= 0; i--) KeyUp(mods[i]);
  }

  public static void TypeText(string text) {
    if (string.IsNullOrEmpty(text)) return;
    List<INPUT> list = new List<INPUT>();
    foreach (char c in text) {
      if (c == '\r') continue;
      if (c == '\n') {
        list.Add(KeyInput(0x0D, 0, 0));
        list.Add(KeyInput(0x0D, 0, KEYEVENTF_KEYUP));
        continue;
      }
      if (c == '\t') {
        list.Add(KeyInput(0x09, 0, 0));
        list.Add(KeyInput(0x09, 0, KEYEVENTF_KEYUP));
        continue;
      }
      list.Add(KeyInput(0, c, KEYEVENTF_UNICODE));
      list.Add(KeyInput(0, c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
    }
    if (list.Count == 0) return;
    INPUT[] arr = list.ToArray();
    uint sent = SendInput((uint)arr.Length, arr, InputSize());
    if (sent != arr.Length) {
      foreach (INPUT i in arr) keybd_event(0, (byte)i.U.ki.wScan, i.U.ki.dwFlags, UIntPtr.Zero);
    }
  }

  static bool IsCloaked(IntPtr hWnd) {
    try {
      int cloaked;
      int hr = DwmGetWindowAttribute(hWnd, 14, out cloaked, sizeof(int));
      return hr == 0 && cloaked != 0;
    } catch { return false; }
  }

  public class WinRow {
    public long hwnd;
    public int pid;
    public string title;
    public string process;
  }

  public static List<WinRow> ListWindows() {
    List<WinRow> rows = new List<WinRow>();
    IntPtr shell = GetShellWindow();
    EnumWindows(delegate(IntPtr hWnd, IntPtr lp) {
      try {
        if (hWnd == shell) return true;
        if (!IsWindowVisible(hWnd)) return true;
        int len = GetWindowTextLength(hWnd);
        if (len <= 0) return true;
        int ex = GetWindowLong(hWnd, -20);
        if ((ex & 0x00000080) != 0) return true;
        if (GetWindow(hWnd, 4) != IntPtr.Zero && (ex & 0x00040000) == 0) return true;
        if (IsCloaked(hWnd)) return true;
        StringBuilder sb = new StringBuilder(len + 2);
        GetWindowText(hWnd, sb, sb.Capacity);
        string title = sb.ToString();
        if (string.IsNullOrWhiteSpace(title)) return true;
        StringBuilder cls = new StringBuilder(256);
        GetClassName(hWnd, cls, cls.Capacity);
        string className = cls.ToString();
        if (className == "Progman" || className == "WorkerW" || className == "Shell_TrayWnd") return true;
        uint pid;
        GetWindowThreadProcessId(hWnd, out pid);
        string proc = "";
        try { proc = Process.GetProcessById((int)pid).ProcessName; } catch {}
        if (string.Equals(proc, "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) {
          proc = title;
        }
        WinRow r = new WinRow();
        r.hwnd = hWnd.ToInt64();
        r.pid = (int)pid;
        r.title = title;
        r.process = proc;
        rows.Add(r);
      } catch {}
      return true;
    }, IntPtr.Zero);
    return rows;
  }

  public static bool Focus(long hwnd) {
    IntPtr h = new IntPtr(hwnd);
    if (IsIconic(h)) ShowWindow(h, 9);
    IntPtr fg = GetForegroundWindow();
    uint fgThread = 0; uint dummy;
    if (fg != IntPtr.Zero) fgThread = GetWindowThreadProcessId(fg, out dummy);
    uint me = GetCurrentThreadId();
    bool attached = false;
    if (fgThread != 0 && fgThread != me) attached = AttachThreadInput(me, fgThread, true);
    BringWindowToTop(h);
    bool ok = SetForegroundWindow(h);
    if (attached) AttachThreadInput(me, fgThread, false);
    if (GetForegroundWindow() != h) {
      Tap(0x12);
      ok = SetForegroundWindow(h);
    }
    return ok || GetForegroundWindow() == h;
  }

  public static bool Close(long hwnd) {
    return PostMessage(new IntPtr(hwnd), WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
  }
}
'@

try {
  Add-Type -TypeDefinition $source -Language CSharp
} catch {
  [Console]::Out.WriteLine('{"event":"fatal","error":' + (ConvertTo-Json -Compress ([string]$_.Exception.Message)) + '}')
  exit 2
}

$script:UiInteractiveTypes = @{
  'ControlType.Button' = 'Button'
  'ControlType.Edit' = 'Edit'
  'ControlType.Document' = 'Document'
  'ControlType.Hyperlink' = 'Hyperlink'
  'ControlType.MenuItem' = 'MenuItem'
  'ControlType.TabItem' = 'TabItem'
  'ControlType.ListItem' = 'ListItem'
  'ControlType.CheckBox' = 'CheckBox'
  'ControlType.RadioButton' = 'RadioButton'
  'ControlType.ComboBox' = 'ComboBox'
  'ControlType.TreeItem' = 'TreeItem'
  'ControlType.SplitButton' = 'SplitButton'
  'ControlType.Text' = 'Text'
}

function Normalize-UiText([string]$s) {
  if ([string]::IsNullOrWhiteSpace($s)) { return '' }
  return ([regex]::Replace($s.ToLowerInvariant(), '[^a-z0-9]+', ' ')).Trim()
}

function Inspect-ForegroundUi([int]$maxElements = 60, [switch]$KeepNodes) {
  $fg = [TopControlNative]::GetForegroundWindow()
  if ($fg -eq [IntPtr]::Zero) {
    return @{ ok = $false; error = 'No active foreground window found.'; elements = @() }
  }
  try {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($fg)
  } catch {
    return @{ ok = $false; error = ('UI Automation unavailable: ' + [string]$_.Exception.Message); elements = @() }
  }
  if ($null -eq $root) {
    return @{ ok = $false; error = 'Could not read active foreground window.'; elements = @() }
  }
  $windowTitle = ''
  try { $windowTitle = [string]$root.Current.Name } catch {}
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $queue = New-Object System.Collections.Queue
  $queue.Enqueue(@($root, 0))
  $results = New-Object System.Collections.Generic.List[object]
  $nodes = New-Object System.Collections.Generic.List[object]
  $visited = 0
  $maxVisited = 420

  while ($queue.Count -gt 0 -and $visited -lt $maxVisited -and $results.Count -lt $maxElements) {
    $pair = $queue.Dequeue()
    $node = $pair[0]
    $depth = [int]$pair[1]
    $visited++
    try {
      if ($depth -gt 0) {
        $cur = $node.Current
        $ctProg = if ($cur.ControlType) { [string]$cur.ControlType.ProgrammaticName } else { '' }
        $shortType = $script:UiInteractiveTypes[$ctProg]
        if ($shortType -and -not $cur.IsOffscreen) {
          $rect = $cur.BoundingRectangle
          if (-not [double]::IsInfinity($rect.Width) -and -not [double]::IsInfinity($rect.Height) -and $rect.Width -gt 2 -and $rect.Height -gt 2) {
            $name = if ($cur.Name) { ([string]$cur.Name).Trim() } else { '' }
            $autoId = if ($cur.AutomationId) { ([string]$cur.AutomationId).Trim() } else { '' }
            $isEdit = ($shortType -eq 'Edit' -or $shortType -eq 'Document' -or $shortType -eq 'ComboBox')
            if ($name.Length -gt 0 -or $autoId.Length -gt 0 -or $isEdit) {
              if ($name.Length -gt 120) { $name = $name.Substring(0, 120) }
              $cx = [int][math]::Round($rect.Left + ($rect.Width / 2.0))
              $cy = [int][math]::Round($rect.Top + ($rect.Height / 2.0))
              $info = @{
                name = $name
                controlType = $shortType
                automationId = $autoId
                x = $cx
                y = $cy
                width = [int][math]::Round($rect.Width)
                height = [int][math]::Round($rect.Height)
              }
              $results.Add($info)
              if ($KeepNodes) { $nodes.Add(@{ info = $info; node = $node }) }
            }
          }
        }
      }
      if ($depth -lt 8) {
        $child = $walker.GetFirstChild($node)
        $childCount = 0
        while ($null -ne $child -and $childCount -lt 60) {
          $queue.Enqueue(@($child, $depth + 1))
          $child = $walker.GetNextSibling($child)
          $childCount++
        }
      }
    } catch {}
  }

  $out = @{
    ok = $true
    windowTitle = $windowTitle
    elements = @($results.ToArray())
  }
  if ($KeepNodes) { $out.nodes = $nodes }
  return $out
}

function Find-BestUiNode([string]$query, [bool]$preferEdit) {
  $q = Normalize-UiText $query
  if (-not $q) { return @{ ok = $false; error = 'Empty UI element query.' } }
  $inspected = Inspect-ForegroundUi -maxElements 80 -KeepNodes
  if (-not $inspected.ok) { return $inspected }
  $best = $null
  $bestScore = 0
  $qWords = @($q.Split(' ') | Where-Object { $_.Length -gt 0 })
  foreach ($entry in $inspected.nodes) {
    $info = $entry.info
    $name = Normalize-UiText ([string]$info.name)
    $autoId = Normalize-UiText ([string]$info.automationId)
    $type = Normalize-UiText ([string]$info.controlType)
    $score = 0
    if ($name -eq $q -or $autoId -eq $q) { $score = 100 }
    elseif ($name -and $name.StartsWith($q)) { $score = 82 }
    elseif ($autoId -and $autoId.StartsWith($q)) { $score = 78 }
    elseif ($name -and $name.Contains($q)) { $score = 68 }
    elseif ($autoId -and $autoId.Contains($q)) { $score = 62 }
    else {
      $target = "$name $autoId $type".Trim()
      if ($qWords.Count -gt 0 -and $target) {
        $hits = 0
        foreach ($w in $qWords) { if ($target.Contains($w)) { $hits++ } }
        if ($hits -gt 0) { $score = [int][math]::Round(($hits / $qWords.Count) * 58) }
      }
    }
    if ($score -gt 0 -and $preferEdit -and ($type -eq 'edit' -or $type -eq 'document' -or $type -eq 'combobox')) {
      $score += 15
    }
    if ($score -gt $bestScore) {
      $bestScore = $score
      $best = $entry
    }
  }
  if ($null -eq $best -or $bestScore -lt 25) {
    return @{ ok = $false; error = "No UI element matching '$query' found in '$($inspected.windowTitle)'." }
  }
  return @{ ok = $true; entry = $best; windowTitle = $inspected.windowTitle }
}

function Reply($obj) {
  [Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 6 -InputObject $obj))
  [Console]::Out.Flush()
}

Reply @{ event = 'ready'; inputSize = [TopControlNative]::InputSize(); pid = $PID }

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if ($line.Length -eq 0) { continue }
  $id = $null
  try {
    $cmd = $line | ConvertFrom-Json
    $id = $cmd.id
    $op = [string]$cmd.op
    $result = @{ id = $id; ok = $true }
    switch ($op) {
      'ping' { $result.pong = $true }
      'move' { [TopControlNative]::MoveBy([int]$cmd.dx, [int]$cmd.dy) }
      'click' { [TopControlNative]::Click([string]$cmd.button) }
      'click_at' {
        $cx = [int]$cmd.x
        $cy = [int]$cmd.y
        $mode = if ($cmd.mode) { [string]$cmd.mode } else { 'left' }
        [TopControlNative]::ClickAt($cx, $cy, $mode)
        $result.message = "Clicked ($mode) at ($cx, $cy)."
      }
      'scroll' { [TopControlNative]::Scroll([int]$cmd.wheel) }
      'type' { [TopControlNative]::TypeText([string]$cmd.text) }
      'tap' { [TopControlNative]::Tap([uint16]$cmd.vk) }
      'chord' {
        $mods = @()
        if ($cmd.mods) { $mods = @($cmd.mods | ForEach-Object { [uint16]$_ }) }
        [TopControlNative]::Chord([uint16[]]$mods, [uint16]$cmd.vk)
      }
      'lock' { $result.locked = [TopControlNative]::LockWorkStation() }
      'windows' {
        $rows = @([TopControlNative]::ListWindows() | ForEach-Object { @{ hwnd = $_.hwnd; pid = $_.pid; title = $_.title; process = $_.process } })
        $result.windows = $rows
      }
      'focus' { $result.focused = [TopControlNative]::Focus([long]$cmd.hwnd) }
      'close' { $result.closed = [TopControlNative]::Close([long]$cmd.hwnd) }
      'inspect_ui' {
        $insp = Inspect-ForegroundUi -maxElements 60
        $result.ok = [bool]$insp.ok
        $result.windowTitle = $insp.windowTitle
        $result.elements = $insp.elements
        if ($insp.error) { $result.error = $insp.error }
      }
      'click_ui' {
        $q = [string]$cmd.query
        $found = Find-BestUiNode $q $false
        if (-not $found.ok) {
          $result.ok = $false
          $result.error = $found.error
        } else {
          $elInfo = $found.entry.info
          $node = $found.entry.node
          $invoked = $false
          try {
            $patternObj = $null
            if ($node.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$patternObj)) {
              $patternObj.Invoke()
              $invoked = $true
            }
          } catch {}
          if (-not $invoked) {
            [TopControlNative]::ClickAt([int]$elInfo.x, [int]$elInfo.y, 'left')
          }
          $label = if ($elInfo.name) { $elInfo.name } else { $elInfo.automationId }
          $result.element = $elInfo
          $result.message = "Clicked $($elInfo.controlType) '$label' at ($($elInfo.x), $($elInfo.y))."
        }
      }
      'type_ui' {
        $q = [string]$cmd.query
        $txt = [string]$cmd.text
        $found = Find-BestUiNode $q $true
        if (-not $found.ok) {
          $result.ok = $false
          $result.error = $found.error
        } else {
          $elInfo = $found.entry.info
          $node = $found.entry.node
          $usedValue = $false
          try {
            $valPattern = $null
            if ($node.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valPattern)) {
              if (-not $valPattern.Current.IsReadOnly) {
                $valPattern.SetValue($txt)
                $usedValue = $true
              }
            }
          } catch {}
          if (-not $usedValue) {
            try { $node.SetFocus() } catch {}
            [TopControlNative]::ClickAt([int]$elInfo.x, [int]$elInfo.y, 'left')
            Start-Sleep -Milliseconds 80
            [TopControlNative]::TypeText($txt)
          }
          $label = if ($elInfo.name) { $elInfo.name } else { $elInfo.automationId }
          $result.element = $elInfo
          $result.message = "Typed into $($elInfo.controlType) '$label'."
        }
      }
      default { $result.ok = $false; $result.error = "unknown op $op" }
    }
    Reply $result
  } catch {
    Reply @{ id = $id; ok = $false; error = [string]$_.Exception.Message }
  }
}
