export const APP_VERSION = '0.5.0'
export const DEFAULT_PORT = 47821
export const PIN_TTL_MS = 5 * 60 * 1000
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024
export const CLIPBOARD_HISTORY_LIMIT = 40
export const MAX_PIN_ATTEMPTS = 8
export const PIN_LOCKOUT_MS = 30_000
export const TASK_LOG_LIMIT = 40

export type ShelfSource = 'pc' | 'phone'

export interface ShelfItem {
  id: string
  name: string
  size: number
  mime: string
  source: ShelfSource
  createdAt: number
}

export interface ClipboardEntry {
  id: string
  text: string
  createdAt: number
}

export interface ConnectedDevice {
  id: string
  name: string
  since: number
}

export type InternetStatus = 'off' | 'starting' | 'ready' | 'error'

export interface AiPublicSettings {
  endpoint: string
  model: string
  configured: boolean
  hasKey: boolean
}

export interface WindowInfo {
  title: string
  process: string
  pid: number
}

export interface UiElementInfo {
  name: string
  controlType: string
  automationId?: string
  x: number
  y: number
  width: number
  height: number
}

export interface UiInspectResult {
  ok: boolean
  windowTitle?: string
  elements: UiElementInfo[]
  error?: string
}

export interface UiActionResult {
  ok: boolean
  message: string
  element?: UiElementInfo
}

export interface UpdateInfo {
  currentVersion: string
  latestVersion?: string
  updateAvailable: boolean
  downloadUrl?: string
  releaseUrl?: string
  checkedAt?: number
  error?: string
}

export type BrowseFolder = 'downloads' | 'desktop' | 'documents'

export interface BrowseFile {
  name: string
  folder: BrowseFolder
  size: number
  modifiedAt: number
}

export interface TaskEvent {
  id: string
  role: 'user' | 'system' | 'step' | 'result' | 'error'
  text: string
  imageUrl?: string
  windows?: WindowInfo[]
  files?: BrowseFile[]
  createdAt: number
}

export interface HubState {
  version: string
  pin: string
  pinExpiresAt: number
  urls: string[]
  qrDataUrl: string
  port: number
  hostHint: string
  connected: ConnectedDevice | null
  clipboard: ClipboardEntry[]
  shelf: ShelfItem[]
  platform: NodeJS.Platform
  mockNative: boolean
  lastAction: string | null
  internetEnabled: boolean
  internetStatus: InternetStatus
  internetUrl: string | null
  internetError: string | null
  tasks: TaskEvent[]
  ai: AiPublicSettings
  openAtLogin: boolean
  update?: UpdateInfo
}

export type MouseButton = 'left' | 'right'

export type MediaAction = 'playpause' | 'next' | 'prev' | 'volup' | 'voldown' | 'mute'

export type PowerAction = 'lock' | 'sleep' | 'restart' | 'shutdown'

export type ShortcutAction =
  | 'altTab'
  | 'nextTab'
  | 'prevTab'
  | 'nextSlide'
  | 'prevSlide'
  | 'screenshot'
  | 'enter'
  | 'backspace'
  | 'escape'
  | 'paste'
  | 'copy'
  | 'cut'
  | 'undo'
  | 'selectAll'
  | 'winD'
  | 'altF4'
  | 'space'
  | 'tab'
  | 'left'
  | 'right'
  | 'up'
  | 'down'

export type ClientMessage =
  | { type: 'auth'; session: string }
  | { type: 'mouse.move'; dx: number; dy: number }
  | { type: 'mouse.click'; button: MouseButton }
  | { type: 'mouse.scroll'; dy: number }
  | { type: 'key.type'; text: string }
  | { type: 'key.tap'; key: ShortcutAction }
  | { type: 'key.combo'; combo: string }
  | { type: 'media'; action: MediaAction }
  | { type: 'power'; action: PowerAction }
  | { type: 'clipboard.push'; text: string }
  | { type: 'clipboard.pull' }
  | { type: 'shelf.list' }
  | { type: 'task.run'; text: string }
  | { type: 'task.stop' }
  | { type: 'ping' }

export type ServerMessage =
  | { type: 'auth.ok'; device: ConnectedDevice }
  | { type: 'auth.error'; error: string }
  | { type: 'clipboard'; text: string; history: ClipboardEntry[] }
  | { type: 'shelf'; items: ShelfItem[] }
  | { type: 'status'; connected: boolean }
  | { type: 'screenshot'; id: string; name: string }
  | { type: 'task.event'; event: TaskEvent }
  | { type: 'task.log'; events: TaskEvent[] }
  | { type: 'error'; error: string }
  | { type: 'pong' }
  | { type: 'kicked' }

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
