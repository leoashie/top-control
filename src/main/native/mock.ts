import { deflateSync } from 'node:zlib'
import type { MediaAction, MouseButton, PowerAction, ShortcutAction, UiActionResult, UiElementInfo, UiInspectResult, WindowInfo } from '../../shared/protocol'
import { findBestUiElement } from './ui-match'
import type { NativeController, NativeEvent } from './types'

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (const byte of buf) {
    crc ^= byte
    for (let i = 0; i < 8; i += 1) {
      const mask = -(crc & 1)
      crc = (crc >>> 1) ^ (0xedb88320 & mask)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

export function createSolidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1)
    raw[row] = 0
    for (let x = 0; x < width; x += 1) {
      const i = row + 1 + x * 3
      raw[i] = rgb[0]
      raw[i + 1] = rgb[1]
      raw[i + 2] = rgb[2]
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

export class MockNativeController implements NativeController {
  readonly mocked = true
  cursor = { x: 0, y: 0 }
  typed = ''
  volume = 50
  muted = false
  brightness = 70
  windows: WindowInfo[] = [
    { title: 'Top Control', process: 'Top Control', pid: 1001 },
    { title: 'Mock Browser', process: 'chrome', pid: 1002 }
  ]
  uiWindowTitle = 'Mock Browser'
  uiElements: UiElementInfo[] = [
    { name: 'Search', controlType: 'Edit', automationId: 'search-box', x: 420, y: 64, width: 320, height: 32 },
    { name: 'Sign In', controlType: 'Button', automationId: 'btn-signin', x: 1180, y: 64, width: 96, height: 34 },
    { name: 'Email', controlType: 'Edit', automationId: 'email-input', x: 640, y: 310, width: 280, height: 36 },
    { name: 'Password', controlType: 'Edit', automationId: 'password-input', x: 640, y: 370, width: 280, height: 36 },
    { name: 'Submit', controlType: 'Button', automationId: 'btn-submit', x: 640, y: 430, width: 120, height: 38 }
  ]
  private readonly events: NativeEvent[] = []

  getEvents(): NativeEvent[] {
    return [...this.events]
  }

  private record(kind: string, detail?: Record<string, unknown>): void {
    this.events.push({ kind, detail, at: Date.now() })
  }

  async moveMouse(dx: number, dy: number): Promise<void> {
    this.cursor.x += dx
    this.cursor.y += dy
    this.record('mouse.move', { dx, dy, x: this.cursor.x, y: this.cursor.y })
  }

  async click(button: MouseButton): Promise<void> {
    this.record('mouse.click', { button })
  }

  async scroll(dy: number): Promise<void> {
    this.record('mouse.scroll', { dy })
  }

  async typeText(text: string): Promise<void> {
    this.typed += text
    this.record('key.type', { text })
  }

  async tap(key: ShortcutAction): Promise<void> {
    this.record('key.tap', { key })
  }

  async pressCombo(combo: string): Promise<void> {
    this.record('key.combo', { combo })
  }

  async media(action: MediaAction): Promise<void> {
    this.record('media', { action })
  }

  async power(action: PowerAction): Promise<void> {
    this.record('power', { action })
  }

  async screenshot(): Promise<Buffer> {
    this.record('screenshot')
    return createSolidPng(320, 180, [36, 92, 74])
  }

  async setVolume(level: number): Promise<void> {
    this.volume = Math.max(0, Math.min(100, Math.round(level)))
    this.record('volume.set', { level: this.volume })
  }

  async setMuted(muted: boolean): Promise<void> {
    this.muted = muted
    this.record('volume.mute', { muted })
  }

  async setBrightness(level: number): Promise<void> {
    this.brightness = Math.max(0, Math.min(100, Math.round(level)))
    this.record('brightness.set', { level: this.brightness })
  }

  async listWindows(): Promise<WindowInfo[]> {
    this.record('windows.list')
    return [...this.windows]
  }

  async focusWindow(query: string): Promise<boolean> {
    const match = this.findWindow(query)
    this.record('windows.focus', { query, found: Boolean(match) })
    return Boolean(match)
  }

  async closeWindow(query: string): Promise<boolean> {
    const match = this.findWindow(query)
    if (!match) {
      this.record('windows.close', { query, found: false })
      return false
    }
    this.windows = this.windows.filter((item) => item.pid !== match.pid)
    this.record('windows.close', { query, found: true, pid: match.pid })
    return true
  }

  async minimizeAll(): Promise<void> {
    this.record('windows.minimizeAll')
  }


  async inspectUi(): Promise<UiInspectResult> {
    this.record('ui.inspect', { count: this.uiElements.length })
    return { ok: true, windowTitle: this.uiWindowTitle, elements: [...this.uiElements] }
  }

  async clickUi(query: string): Promise<UiActionResult> {
    const match = findBestUiElement(this.uiElements, query, false)
    if (!match) {
      this.record('ui.click', { query, ok: false })
      return { ok: false, message: `No UI element matching '${query}' found in '${this.uiWindowTitle}'.` }
    }
    this.cursor = { x: match.x, y: match.y }
    this.record('ui.click', { query, ok: true, element: match })
    return { ok: true, message: `Clicked ${match.controlType} '${match.name}' at (${match.x}, ${match.y}).`, element: match }
  }

  async typeUi(fieldQuery: string, text: string): Promise<UiActionResult> {
    const match = findBestUiElement(this.uiElements, fieldQuery, true)
    if (!match) {
      this.record('ui.type', { query: fieldQuery, ok: false })
      return { ok: false, message: `No input field matching '${fieldQuery}' found in '${this.uiWindowTitle}'.` }
    }
    this.cursor = { x: match.x, y: match.y }
    this.typed += text
    this.record('ui.type', { query: fieldQuery, text, ok: true, element: match })
    return { ok: true, message: `Typed into ${match.controlType} '${match.name}'.`, element: match }
  }

  async clickAt(x: number, y: number, mode: 'left' | 'right' | 'double' = 'left'): Promise<UiActionResult> {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) {
      return { ok: false, message: 'Invalid screen coordinates.' }
    }
    const cx = Math.round(x)
    const cy = Math.round(y)
    this.cursor = { x: cx, y: cy }
    this.record('mouse.clickAt', { x: cx, y: cy, mode, ok: true })
    return { ok: true, message: `Clicked (${mode}) at (${cx}, ${cy}).` }
  }

  private findWindow(query: string): WindowInfo | undefined {
    const needle = query.trim().toLowerCase()
    return this.windows.find(
      (item) =>
        item.title.toLowerCase().includes(needle) ||
        item.process.toLowerCase().includes(needle) ||
        String(item.pid) === needle
    )
  }
}

export function createMockController(): NativeController {
  return new MockNativeController()
}
