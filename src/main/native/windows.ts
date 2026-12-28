import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { MediaAction, MouseButton, PowerAction, ShortcutAction, UiActionResult, UiInspectResult, WindowInfo } from '../../shared/protocol'
import type { NativeController, NativeEvent } from './types'
import {
  INPUT_SIZE_X64,
  KEYEVENTF_KEYUP,
  KEYEVENTF_UNICODE,
  MOUSEEVENTF_LEFTDOWN,
  MOUSEEVENTF_LEFTUP,
  MOUSEEVENTF_RIGHTDOWN,
  MOUSEEVENTF_RIGHTUP,
  MOUSEEVENTF_WHEEL,
  writeKeyboardInput,
  writeMouseInput
} from './win32-input'

const execFileAsync = promisify(execFile)

const VK: Record<string, number> = {
  backspace: 0x08,
  tab: 0x09,
  enter: 0x0d,
  shift: 0x10,
  control: 0x11,
  alt: 0x12,
  escape: 0x1b,
  pageup: 0x21,
  pagedown: 0x22,
  left: 0x25,
  right: 0x27,
  snapshot: 0x2c,
  space: 0x20,
  up: 0x26,
  down: 0x28,
  lwin: 0x5b,
  f4: 0x73,
  volumeMute: 0xad,
  volumeDown: 0xae,
  volumeUp: 0xaf,
  mediaNext: 0xb0,
  mediaPrev: 0xb1,
  mediaPlayPause: 0xb3
}

type KoffiModule = typeof import('koffi')

interface WinApi {
  GetCursorPos: (point: { x: number; y: number }) => boolean
  SetCursorPos: (x: number, y: number) => boolean
  mouse_event: (flags: number, dx: number, dy: number, data: number, extra: number) => void
  keybd_event: (vk: number, scan: number, flags: number, extra: number) => void
  SendInput: (count: number, inputs: Buffer, size: number) => number
  LockWorkStation: () => boolean
}

async function loadWinApi(): Promise<WinApi> {
  const koffi = (await import('koffi')) as unknown as KoffiModule
  const user32 = koffi.load('user32.dll')
  const POINT = koffi.struct('POINT', { x: 'long', y: 'long' })
  return {
    GetCursorPos: user32.func('__stdcall', 'GetCursorPos', 'bool', [koffi.out(koffi.pointer(POINT))]),
    SetCursorPos: user32.func('__stdcall', 'SetCursorPos', 'bool', ['int', 'int']),
    mouse_event: user32.func('__stdcall', 'mouse_event', 'void', ['uint32', 'uint32', 'uint32', 'uint32', 'uintptr']),
    keybd_event: user32.func('__stdcall', 'keybd_event', 'void', ['uint8', 'uint8', 'uint32', 'uintptr']),
    SendInput: user32.func('__stdcall', 'SendInput', 'uint32', ['uint32', 'void *', 'int']),
    LockWorkStation: user32.func('__stdcall', 'LockWorkStation', 'bool', [])
  }
}

export class WindowsNativeController implements NativeController {
  readonly mocked = false
  private muted = false
  private readonly events: NativeEvent[] = []

  constructor(private readonly api: WinApi) {}

  getEvents(): NativeEvent[] {
    return [...this.events]
  }

  private record(kind: string, detail?: Record<string, unknown>): void {
    this.events.push({ kind, detail, at: Date.now() })
    if (this.events.length > 200) {
      this.events.shift()
    }
  }

  async moveMouse(dx: number, dy: number): Promise<void> {
    const point = { x: 0, y: 0 }
    this.api.GetCursorPos(point)
    this.api.SetCursorPos(Math.round(point.x + dx), Math.round(point.y + dy))
    this.record('mouse.move', { dx, dy })
  }

  private sendMouse(flags: number, data = 0): void {
    const input = writeMouseInput(flags, data)
    const sent = this.api.SendInput(1, input, INPUT_SIZE_X64)
    if (sent !== 1) {
      this.api.mouse_event(flags, 0, 0, data >>> 0, 0)
    }
  }

  async click(button: MouseButton): Promise<void> {
    if (button === 'right') {
      this.sendMouse(MOUSEEVENTF_RIGHTDOWN)
      this.sendMouse(MOUSEEVENTF_RIGHTUP)
    } else {
      this.sendMouse(MOUSEEVENTF_LEFTDOWN)
      this.sendMouse(MOUSEEVENTF_LEFTUP)
    }
    this.record('mouse.click', { button })
  }

  async scroll(dy: number): Promise<void> {
    const wheel = Math.round(-dy * 120)
    this.sendMouse(MOUSEEVENTF_WHEEL, wheel)
    this.record('mouse.scroll', { dy })
  }

  async typeText(text: string): Promise<void> {
    for (const char of text) {
      const scan = char.charCodeAt(0)
      const down = writeKeyboardInput(scan, KEYEVENTF_UNICODE)
      const up = writeKeyboardInput(scan, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)
      this.api.SendInput(1, down, INPUT_SIZE_X64)
      this.api.SendInput(1, up, INPUT_SIZE_X64)
    }
    this.record('key.type', { length: text.length })
  }

  private tapVk(vk: number): void {
    this.api.keybd_event(vk, 0, 0, 0)
    this.api.keybd_event(vk, 0, KEYEVENTF_KEYUP, 0)
  }

  private chord(modifiers: number[], vk: number): void {
    for (const modifier of modifiers) {
      this.api.keybd_event(modifier, 0, 0, 0)
    }
    this.tapVk(vk)
    for (const modifier of [...modifiers].reverse()) {
      this.api.keybd_event(modifier, 0, KEYEVENTF_KEYUP, 0)
    }
  }

  async tap(key: ShortcutAction): Promise<void> {
    switch (key) {
      case 'enter':
        this.tapVk(VK.enter)
        break
      case 'backspace':
        this.tapVk(VK.backspace)
        break
      case 'escape':
        this.tapVk(VK.escape)
        break
      case 'paste':
        this.chord([VK.control], 0x56)
        break
      case 'copy':
        this.chord([VK.control], 0x43)
        break
      case 'cut':
        this.chord([VK.control], 0x58)
        break
      case 'undo':
        this.chord([VK.control], 0x5a)
        break
      case 'selectAll':
        this.chord([VK.control], 0x41)
        break
      case 'winD':
        this.chord([VK.lwin], 0x44)
        break
      case 'altF4':
        this.chord([VK.alt], VK.f4)
        break
      case 'space':
        this.tapVk(VK.space)
        break
      case 'tab':
        this.tapVk(VK.tab)
        break
      case 'left':
        this.tapVk(VK.left)
        break
      case 'right':
        this.tapVk(VK.right)
        break
      case 'up':
        this.tapVk(VK.up)
        break
      case 'down':
        this.tapVk(VK.down)
        break
      case 'altTab':
        this.chord([VK.alt], VK.tab)
        break
      case 'nextTab':
        this.chord([VK.control], VK.tab)
        break
      case 'prevTab':
        this.chord([VK.control, VK.shift], VK.tab)
        break
      case 'nextSlide':
        this.tapVk(VK.right)
        break
      case 'prevSlide':
        this.tapVk(VK.left)
        break
      case 'screenshot':
        this.chord([VK.lwin, VK.shift], 0x53)
        break
      default:
        break
    }
    this.record('key.tap', { key })
  }

  async pressCombo(combo: string): Promise<void> {
    const parts = combo
      .toLowerCase()
      .split('+')
      .map((part) => part.trim())
      .filter(Boolean)
    const aliases: Record<string, ShortcutAction | string> = {
      esc: 'escape',
      escape: 'escape',
      enter: 'enter',
      return: 'enter',
      backspace: 'backspace',
      space: 'space',
      tab: 'tab',
      left: 'left',
      right: 'right',
      up: 'up',
      down: 'down',
      'alt+tab': 'altTab',
      'alt+f4': 'altF4',
      'win+d': 'winD',
      'ctrl+c': 'copy',
      'ctrl+v': 'paste',
      'ctrl+x': 'cut',
      'ctrl+z': 'undo',
      'ctrl+a': 'selectAll'
    }
    const joined = parts.join('+')
    const mapped = aliases[joined]
    if (mapped && !mapped.includes('+')) {
      await this.tap(mapped as ShortcutAction)
      this.record('key.combo', { combo })
      return
    }
    const modifiers: number[] = []
    let vk: number | null = null
    for (const part of parts) {
      if (part === 'ctrl' || part === 'control') modifiers.push(VK.control)
      else if (part === 'alt') modifiers.push(VK.alt)
      else if (part === 'shift') modifiers.push(VK.shift)
      else if (part === 'win' || part === 'meta') modifiers.push(VK.lwin)
      else if (part.length === 1) vk = part.toUpperCase().charCodeAt(0)
      else if (part in VK) vk = VK[part] ?? null
      else if (part === 'esc') vk = VK.escape
      else if (part === 'f4') vk = VK.f4
    }
    if (vk !== null) {
      this.chord(modifiers, vk)
    }
    this.record('key.combo', { combo })
  }

  async media(action: MediaAction): Promise<void> {
    const map: Record<MediaAction, number> = {
      playpause: VK.mediaPlayPause,
      next: VK.mediaNext,
      prev: VK.mediaPrev,
      volup: VK.volumeUp,
      voldown: VK.volumeDown,
      mute: VK.volumeMute
    }
    this.tapVk(map[action])
    this.record('media', { action })
  }

  async power(action: PowerAction): Promise<void> {
    if (action === 'lock') {
      this.api.LockWorkStation()
    } else if (action === 'sleep') {
      await execFileAsync('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'])
    } else if (action === 'restart') {
      await execFileAsync('shutdown.exe', ['/r', '/t', '5'])
    } else {
      await execFileAsync('shutdown.exe', ['/s', '/t', '5'])
    }
    this.record('power', { action })
  }

  async setVolume(level: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(level)))
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `$w = New-Object -ComObject WScript.Shell; 1..50 | ForEach-Object { $w.SendKeys([char]174) }; 1..${Math.round(clamped / 2)} | ForEach-Object { $w.SendKeys([char]175) }`
    ])
    this.record('volume.set', { level: clamped })
  }

  async setMuted(muted: boolean): Promise<void> {
    if (this.muted !== muted) {
      this.tapVk(VK.volumeMute)
      this.muted = muted
    }
    this.record('volume.mute', { muted })
  }

  async setBrightness(level: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(level)))
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | ForEach-Object { $_.WmiSetBrightness(1, ${clamped}) }`
    ])
    this.record('brightness.set', { level: clamped })
  }

  async listWindows(): Promise<WindowInfo[]> {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      'Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object Id, ProcessName, MainWindowTitle | ConvertTo-Json -Compress'
    ])
    const parsed = JSON.parse(String(stdout || '[]')) as
      | { Id: number; ProcessName: string; MainWindowTitle: string }
      | { Id: number; ProcessName: string; MainWindowTitle: string }[]
    const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : []
    this.record('windows.list')
    return rows.map((row) => ({
      pid: Number(row.Id),
      process: String(row.ProcessName),
      title: String(row.MainWindowTitle)
    }))
  }

  async focusWindow(query: string): Promise<boolean> {
    const windows = await this.listWindows()
    const needle = query.trim().toLowerCase()
    const match = windows.find(
      (item) =>
        item.title.toLowerCase().includes(needle) ||
        item.process.toLowerCase().includes(needle) ||
        String(item.pid) === needle
    )
    if (!match) {
      return false
    }
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Add-Type @"
using System;
using System.Runtime.InteropServices;
public class TopControlWin {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
$p = Get-Process -Id ${match.pid} -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne 0) { [TopControlWin]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [TopControlWin]::SetForegroundWindow($p.MainWindowHandle) | Out-Null }`
    ])
    this.record('windows.focus', { query, pid: match.pid })
    return true
  }

  async closeWindow(query: string): Promise<boolean> {
    const windows = await this.listWindows()
    const needle = query.trim().toLowerCase()
    const match = windows.find(
      (item) =>
        item.title.toLowerCase().includes(needle) ||
        item.process.toLowerCase().includes(needle) ||
        String(item.pid) === needle
    )
    if (!match) {
      try {
        await execFileAsync('taskkill.exe', ['/IM', `${query}.exe`, '/F'])
        this.record('windows.close', { query, process: true })
        return true
      } catch {
        return false
      }
    }
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `$p = Get-Process -Id ${match.pid} -ErrorAction SilentlyContinue; if ($p) { $p.CloseMainWindow() | Out-Null }`
    ])
    this.record('windows.close', { query, pid: match.pid })
    return true
  }

  async minimizeAll(): Promise<void> {
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      '(New-Object -ComObject Shell.Application).MinimizeAll()'
    ])
    this.record('windows.minimizeAll')
  }

  async screenshot(): Promise<Buffer> {
    this.record('screenshot')
    throw new Error('Use Electron desktopCapturer for screenshots')
  }

  async inspectUi(): Promise<UiInspectResult> {
    return { ok: false, elements: [], error: 'UI Automation requires the PowerShell bridge.' }
  }

  async clickUi(_query: string): Promise<UiActionResult> {
    return { ok: false, message: 'UI Automation requires the PowerShell bridge.' }
  }

  async typeUi(_fieldQuery: string, _text: string): Promise<UiActionResult> {
    return { ok: false, message: 'UI Automation requires the PowerShell bridge.' }
  }

  async clickAt(x: number, y: number, mode: 'left' | 'right' | 'double' = 'left'): Promise<UiActionResult> {
    const cx = Math.round(x)
    const cy = Math.round(y)
    this.api.SetCursorPos(cx, cy)
    if (mode === 'right') {
      await this.click('right')
    } else if (mode === 'double') {
      await this.click('left')
      await this.click('left')
    } else {
      await this.click('left')
    }
    this.record('mouse.clickAt', { x: cx, y: cy, mode })
    return { ok: true, message: `Clicked (${mode}) at (${cx}, ${cy}).` }
  }
}

export async function createWindowsController(): Promise<NativeController> {
  const api = await loadWinApi()
  return new WindowsNativeController(api)
}
