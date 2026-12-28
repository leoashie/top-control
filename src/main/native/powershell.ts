
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { promisify } from 'node:util'
import type { MediaAction, MouseButton, PowerAction, ShortcutAction, UiActionResult, UiInspectResult, WindowInfo } from '../../shared/protocol'
import { parseUiElements } from './ui-match'
import type { NativeController, NativeEvent } from './types'
import { BRIDGE_SCRIPT } from './bridge-script'

const execFileAsync = promisify(execFile)

export const VK: Record<string, number> = {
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
  up: 0x26,
  right: 0x27,
  down: 0x28,
  snapshot: 0x2c,
  space: 0x20,
  lwin: 0x5b,
  f4: 0x73,
  volumeMute: 0xad,
  volumeDown: 0xae,
  volumeUp: 0xaf,
  mediaNext: 0xb0,
  mediaPrev: 0xb1,
  mediaPlayPause: 0xb3
}

export interface BridgeWindow {
  hwnd: number
  pid: number
  title: string
  process: string
}

interface BridgeReply {
  id?: number
  ok?: boolean
  error?: string
  event?: string
  windows?: BridgeWindow[] | BridgeWindow
  [key: string]: unknown
}

export function encodeBridgeCommand(command: Record<string, unknown>): string {
  return JSON.stringify(command) + '\n'
}

export function parseBridgeLine(line: string): BridgeReply | null {
  const trimmed = line.replace(/^\uFEFF/, '').trim()
  if (!trimmed.startsWith('{')) {
    return null
  }
  try {
    return JSON.parse(trimmed) as BridgeReply
  } catch {
    return null
  }
}

export function bridgeSpawnArgs(scriptPath?: string): string[] {
  const base = ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass']
  // -File keeps stdin free for JSON commands. (-Command - would consume stdin as script text.)
  return scriptPath ? [...base, '-File', scriptPath] : [...base, '-Command', '-']
}

export class PowerShellBridge {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private nextId = 1
  private ready: Promise<void> | null = null
  private readyResolve: (() => void) | null = null
  private readyReject: ((error: Error) => void) | null = null
  private pending = new Map<number, { resolve: (reply: BridgeReply) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()
  private starting: Promise<void> | null = null
  lastError: string | null = null
  restarts = 0

  constructor(
    private readonly command = 'powershell.exe',
    private readonly scriptPath?: string
  ) {}

  isRunning(): boolean {
    return Boolean(this.child && this.child.exitCode === null && !this.child.killed)
  }

  async start(): Promise<void> {
    if (this.isRunning() && this.ready) {
      return this.ready
    }
    if (this.starting) {
      return this.starting
    }
    this.starting = this.spawnBridge().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private spawnBridge(): Promise<void> {
    const child = spawn(this.command, bridgeSpawnArgs(this.scriptPath), {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    }) as ChildProcessWithoutNullStreams
    this.child = child
    this.buffer = ''
    let settled = false
    this.ready = new Promise<void>((resolve, reject) => {
      this.readyResolve = () => {
        settled = true
        resolve()
      }
      this.readyReject = (error) => {
        if (!settled) {
          settled = true
          reject(error)
        }
      }
    })
    const readyPromise = this.ready
    const timeout = setTimeout(() => {
      this.readyReject?.(new Error('PowerShell bridge did not become ready in 30s'))
    }, 30000)
    readyPromise.then(() => clearTimeout(timeout), () => clearTimeout(timeout))

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.onData(chunk))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      this.lastError = chunk.trim().slice(0, 500) || this.lastError
    })
    child.on('error', (error) => {
      this.lastError = error.message
      this.readyReject?.(error)
      this.failAll(error)
    })
    child.on('exit', (code) => {
      if (this.child === child) {
        this.child = null
      }
      const error = new Error('PowerShell bridge exited (' + String(code) + ')' + (this.lastError ? ': ' + this.lastError : ''))
      this.readyReject?.(error)
      this.failAll(error)
    })
    child.stdin.on('error', () => undefined)
    if (!this.scriptPath) {
      child.stdin.write(BRIDGE_SCRIPT + '\n')
    }
    return readyPromise
  }

  private onData(chunk: string): void {
    this.buffer += chunk
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 1)
      const reply = parseBridgeLine(line)
      if (reply) {
        if (reply.event === 'ready') {
          this.readyResolve?.()
        } else if (reply.event === 'fatal') {
          this.lastError = String(reply.error ?? 'bridge failed')
          this.readyReject?.(new Error(this.lastError))
        } else if (typeof reply.id === 'number') {
          const waiter = this.pending.get(reply.id)
          if (waiter) {
            this.pending.delete(reply.id)
            clearTimeout(waiter.timer)
            waiter.resolve(reply)
          }
        }
      }
      index = this.buffer.indexOf('\n')
    }
  }

  private failAll(error: Error): void {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer)
      waiter.reject(error)
    }
    this.pending.clear()
  }

  async call(command: Record<string, unknown>, timeoutMs = 8000): Promise<BridgeReply> {
    if (!this.isRunning()) {
      if (this.ready) {
        this.restarts += 1
      }
      await this.start()
    } else if (this.ready) {
      await this.ready
    }
    const child = this.child
    if (!child) {
      throw new Error('PowerShell bridge is not running')
    }
    const id = this.nextId++
    const reply = await new Promise<BridgeReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('PowerShell bridge timed out on ' + String(command.op)))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      child.stdin.write(encodeBridgeCommand({ ...command, id }))
    })
    if (reply.ok === false) {
      throw new Error(reply.error ?? 'PowerShell bridge command failed')
    }
    return reply
  }

  stop(): void {
    this.child?.kill()
    this.child = null
  }
}

const FILLER = new Set(['app', 'apps', 'window', 'windows', 'program', 'application', 'the', 'my'])

export function normalizeWindowQuery(query: string): string[] {
  const base = query
    .toLowerCase()
    .replace(/["']/g, '')
    .replace(/\.exe\b/g, '')
    .replace(/[^\p{L}\p{N}+#. ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const variants = new Set<string>()
  if (base) {
    variants.add(base)
  }
  const words = base.split(' ').filter(Boolean)
  const stripped = words.filter((word) => !FILLER.has(word))
  if (stripped.length > 0) {
    variants.add(stripped.join(' '))
  }
  return [...variants]
}

function clean(value: string): string {
  return value.toLowerCase().replace(/\.exe\b/g, '').trim()
}

export function findWindowMatch<T extends { pid: number; title: string; process: string }>(
  windows: T[],
  query: string
): T | undefined {
  const needles = normalizeWindowQuery(query)
  if (needles.length === 0) {
    return undefined
  }
  const pidNeedle = query.trim()
  const byPid = windows.find((item) => String(item.pid) === pidNeedle)
  if (byPid) {
    return byPid
  }
  for (const needle of needles) {
    const exact = windows.find((item) => clean(item.process) === needle || clean(item.title) === needle)
    if (exact) {
      return exact
    }
  }
  for (const needle of needles) {
    const partial = windows.find((item) => clean(item.title).includes(needle) || clean(item.process).includes(needle))
    if (partial) {
      return partial
    }
  }
  for (const needle of needles) {
    const words = needle.split(' ').filter((word) => word.length > 1)
    if (words.length < 2) {
      continue
    }
    const all = windows.find((item) => {
      const hay = clean(item.title) + ' ' + clean(item.process)
      return words.every((word) => hay.includes(word))
    })
    if (all) {
      return all
    }
  }
  return undefined
}

export class PowerShellNativeController implements NativeController {
  readonly mocked = false
  readonly backend = 'powershell'
  private muted = false
  private readonly events: NativeEvent[] = []

  constructor(readonly bridge: PowerShellBridge) {}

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
    await this.bridge.call({ op: 'move', dx: Math.round(dx), dy: Math.round(dy) })
    this.record('mouse.move', { dx, dy })
  }

  async click(button: MouseButton): Promise<void> {
    await this.bridge.call({ op: 'click', button })
    this.record('mouse.click', { button })
  }

  async scroll(dy: number): Promise<void> {
    await this.bridge.call({ op: 'scroll', wheel: Math.round(-dy * 120) })
    this.record('mouse.scroll', { dy })
  }

  async typeText(text: string): Promise<void> {
    await this.bridge.call({ op: 'type', text })
    this.record('key.type', { length: text.length })
  }

  private async tapVk(vk: number): Promise<void> {
    await this.bridge.call({ op: 'tap', vk })
  }

  private async chord(mods: number[], vk: number): Promise<void> {
    await this.bridge.call({ op: 'chord', mods, vk })
  }

  async tap(key: ShortcutAction): Promise<void> {
    switch (key) {
      case 'enter': await this.tapVk(VK.enter); break
      case 'backspace': await this.tapVk(VK.backspace); break
      case 'escape': await this.tapVk(VK.escape); break
      case 'paste': await this.chord([VK.control], 0x56); break
      case 'copy': await this.chord([VK.control], 0x43); break
      case 'cut': await this.chord([VK.control], 0x58); break
      case 'undo': await this.chord([VK.control], 0x5a); break
      case 'selectAll': await this.chord([VK.control], 0x41); break
      case 'winD': await this.chord([VK.lwin], 0x44); break
      case 'altF4': await this.chord([VK.alt], VK.f4); break
      case 'space': await this.tapVk(VK.space); break
      case 'tab': await this.tapVk(VK.tab); break
      case 'left': await this.tapVk(VK.left); break
      case 'right': await this.tapVk(VK.right); break
      case 'up': await this.tapVk(VK.up); break
      case 'down': await this.tapVk(VK.down); break
      case 'altTab': await this.chord([VK.alt], VK.tab); break
      case 'nextTab': await this.chord([VK.control], VK.tab); break
      case 'prevTab': await this.chord([VK.control, VK.shift], VK.tab); break
      case 'nextSlide': await this.tapVk(VK.right); break
      case 'prevSlide': await this.tapVk(VK.left); break
      case 'screenshot': await this.chord([VK.lwin, VK.shift], 0x53); break
      default: break
    }
    this.record('key.tap', { key })
  }

  async pressCombo(combo: string): Promise<void> {
    const parts = combo.toLowerCase().split('+').map((part) => part.trim()).filter(Boolean)
    const named: Record<string, ShortcutAction> = {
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
    const mapped = named[parts.join('+')]
    if (mapped) {
      await this.tap(mapped)
      this.record('key.combo', { combo })
      return
    }
    const mods: number[] = []
    let vk: number | null = null
    for (const part of parts) {
      if (part === 'ctrl' || part === 'control') mods.push(VK.control)
      else if (part === 'alt') mods.push(VK.alt)
      else if (part === 'shift') mods.push(VK.shift)
      else if (part === 'win' || part === 'meta') mods.push(VK.lwin)
      else if (part === 'esc') vk = VK.escape
      else if (/^f([1-9]|1[0-2])$/.test(part)) vk = 0x70 + Number(part.slice(1)) - 1
      else if (part in VK) vk = VK[part] ?? null
      else if (part.length === 1) vk = part.toUpperCase().charCodeAt(0)
    }
    if (vk !== null) {
      await this.chord(mods, vk)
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
    await this.tapVk(map[action])
    this.record('media', { action })
  }

  async power(action: PowerAction): Promise<void> {
    if (action === 'lock') {
      await this.bridge.call({ op: 'lock' })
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
    for (let i = 0; i < 50; i += 1) {
      await this.tapVk(VK.volumeDown)
    }
    for (let i = 0; i < Math.round(clamped / 2); i += 1) {
      await this.tapVk(VK.volumeUp)
    }
    this.record('volume.set', { level: clamped })
  }

  async setMuted(muted: boolean): Promise<void> {
    if (this.muted !== muted) {
      await this.tapVk(VK.volumeMute)
      this.muted = muted
    }
    this.record('volume.mute', { muted })
  }

  async setBrightness(level: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(level)))
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      'Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | ForEach-Object { $_.WmiSetBrightness(1, ' + clamped + ') }'
    ])
    this.record('brightness.set', { level: clamped })
  }

  async listBridgeWindows(): Promise<BridgeWindow[]> {
    const reply = await this.bridge.call({ op: 'windows' })
    const raw = reply.windows
    const rows = Array.isArray(raw) ? raw : raw ? [raw] : []
    return rows.map((row) => ({
      hwnd: Number(row.hwnd),
      pid: Number(row.pid),
      title: String(row.title ?? ''),
      process: String(row.process ?? '')
    }))
  }

  async listWindows(): Promise<WindowInfo[]> {
    const rows = await this.listBridgeWindows()
    this.record('windows.list', { count: rows.length })
    return rows.map((row) => ({ pid: row.pid, process: row.process, title: row.title }))
  }

  async focusWindow(query: string): Promise<boolean> {
    const match = findWindowMatch(await this.listBridgeWindows(), query)
    if (!match) {
      this.record('windows.focus', { query, found: false })
      return false
    }
    const reply = await this.bridge.call({ op: 'focus', hwnd: match.hwnd })
    const focused = reply.focused !== false
    this.record('windows.focus', { query, pid: match.pid, focused })
    return focused
  }

  async closeWindow(query: string): Promise<boolean> {
    const match = findWindowMatch(await this.listBridgeWindows(), query)
    if (match) {
      const reply = await this.bridge.call({ op: 'close', hwnd: match.hwnd })
      const closed = reply.closed !== false
      this.record('windows.close', { query, pid: match.pid, hwnd: match.hwnd, closed })
      return closed
    }
    const name = normalizeWindowQuery(query).at(-1)?.replace(/\s+/g, '') ?? ''
    if (name && /^[\p{L}\p{N}._-]+$/u.test(name)) {
      try {
        await execFileAsync('taskkill.exe', ['/IM', name + '.exe', '/F'])
        this.record('windows.close', { query, process: name })
        return true
      } catch {
        // fall through
      }
    }
    this.record('windows.close', { query, found: false })
    return false
  }

  async minimizeAll(): Promise<void> {
    await this.chord([VK.lwin], 0x44)
    this.record('windows.minimizeAll')
  }


  async inspectUi(): Promise<UiInspectResult> {
    try {
      const reply = await this.bridge.call({ op: 'inspect_ui' }, 15000)
      if (reply.ok === false) {
        const error = String(reply.error ?? 'Could not inspect active window UI.')
        this.record('ui.inspect', { ok: false, error })
        return { ok: false, elements: [], error }
      }
      const elements = parseUiElements(reply.elements)
      const windowTitle = reply.windowTitle ? String(reply.windowTitle) : undefined
      this.record('ui.inspect', { ok: true, windowTitle, count: elements.length })
      return { ok: true, windowTitle, elements }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.record('ui.inspect', { ok: false, error: message })
      return { ok: false, elements: [], error: message }
    }
  }

  async clickUi(query: string): Promise<UiActionResult> {
    const trimmed = query.trim()
    if (!trimmed) {
      return { ok: false, message: 'Provide a UI element name to click.' }
    }
    try {
      const reply = await this.bridge.call({ op: 'click_ui', query: trimmed }, 15000)
      const element = reply.element ? parseUiElements(reply.element)[0] : undefined
      const message = String(reply.message ?? reply.error ?? (reply.ok === false ? 'Element not found.' : 'Clicked element.'))
      const ok = reply.ok !== false
      this.record('ui.click', { query: trimmed, ok, element })
      return { ok, message, element }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.record('ui.click', { query: trimmed, ok: false, error: message })
      return { ok: false, message }
    }
  }

  async typeUi(fieldQuery: string, text: string): Promise<UiActionResult> {
    const trimmed = fieldQuery.trim()
    if (!trimmed) {
      return { ok: false, message: 'Provide a field name to type into.' }
    }
    try {
      const reply = await this.bridge.call({ op: 'type_ui', query: trimmed, text }, 15000)
      const element = reply.element ? parseUiElements(reply.element)[0] : undefined
      const message = String(reply.message ?? reply.error ?? (reply.ok === false ? 'Field not found.' : 'Typed into field.'))
      const ok = reply.ok !== false
      this.record('ui.type', { query: trimmed, ok, length: text.length, element })
      return { ok, message, element }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.record('ui.type', { query: trimmed, ok: false, error: message })
      return { ok: false, message }
    }
  }

  async clickAt(x: number, y: number, mode: 'left' | 'right' | 'double' = 'left'): Promise<UiActionResult> {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) {
      return { ok: false, message: 'Invalid screen coordinates.' }
    }
    const cx = Math.round(x)
    const cy = Math.round(y)
    try {
      const reply = await this.bridge.call({ op: 'click_at', x: cx, y: cy, mode })
      const ok = reply.ok !== false
      const message = String(reply.message ?? reply.error ?? `Clicked (${mode}) at (${cx}, ${cy}).`)
      this.record('mouse.clickAt', { x: cx, y: cy, mode, ok })
      return { ok, message }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.record('mouse.clickAt', { x: cx, y: cy, mode, ok: false, error: message })
      return { ok: false, message }
    }
  }

  async screenshot(): Promise<Buffer> {
    this.record('screenshot')
    throw new Error('Use Electron desktopCapturer for screenshots')
  }
}
