import type {
  MediaAction,
  MouseButton,
  PowerAction,
  ShortcutAction,
  UiActionResult,
  UiInspectResult,
  WindowInfo
} from '../../shared/protocol'

export interface NativeEvent {
  kind: string
  detail?: Record<string, unknown>
  at: number
}

export interface NativeController {
  readonly mocked: boolean
  moveMouse(dx: number, dy: number): Promise<void>
  click(button: MouseButton): Promise<void>
  scroll(dy: number): Promise<void>
  typeText(text: string): Promise<void>
  tap(key: ShortcutAction): Promise<void>
  pressCombo(combo: string): Promise<void>
  media(action: MediaAction): Promise<void>
  power(action: PowerAction): Promise<void>
  screenshot(): Promise<Buffer>
  setVolume(level: number): Promise<void>
  setMuted(muted: boolean): Promise<void>
  setBrightness(level: number): Promise<void>
  listWindows(): Promise<WindowInfo[]>
  focusWindow(query: string): Promise<boolean>
  closeWindow(query: string): Promise<boolean>
  minimizeAll(): Promise<void>
  inspectUi(): Promise<UiInspectResult>
  clickUi(query: string): Promise<UiActionResult>
  typeUi(fieldQuery: string, text: string): Promise<UiActionResult>
  clickAt(x: number, y: number, mode?: 'left' | 'right' | 'double'): Promise<UiActionResult>
  getEvents(): NativeEvent[]
}
