import type { ClientMessage, ShortcutAction } from '../../shared/protocol'
import { isRecord } from '../../shared/protocol'
import type { ClipboardHistory } from '../clipboard/history'
import type { NativeController } from '../native/types'
import type { FileShelf } from './shelf'

const SHORTCUTS = new Set<ShortcutAction>([
  'altTab',
  'nextTab',
  'prevTab',
  'nextSlide',
  'prevSlide',
  'screenshot',
  'enter',
  'backspace',
  'escape',
  'paste',
  'copy',
  'cut',
  'undo',
  'selectAll',
  'winD',
  'altF4',
  'space',
  'tab',
  'left',
  'right',
  'up',
  'down'
])

export function parseClientMessage(raw: string): ClientMessage | null {
  try {
    const value = JSON.parse(raw) as unknown
    if (!isRecord(value) || typeof value.type !== 'string') {
      return null
    }
    return value as ClientMessage
  } catch {
    return null
  }
}

function asFinite(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export interface DispatchResult {
  screenshot?: { id: string; name: string }
  clipboardText?: string
}

export async function dispatchCommand(
  message: ClientMessage,
  deps: {
    native: NativeController
    clipboard: ClipboardHistory
    shelf: FileShelf
    captureScreenshot: () => Promise<Buffer>
  }
): Promise<DispatchResult> {
  switch (message.type) {
    case 'mouse.move':
      await deps.native.moveMouse(asFinite(message.dx), asFinite(message.dy))
      return {}
    case 'mouse.click':
      await deps.native.click(message.button === 'right' ? 'right' : 'left')
      return {}
    case 'mouse.scroll':
      await deps.native.scroll(asFinite(message.dy))
      return {}
    case 'key.type':
      if (typeof message.text === 'string' && message.text.length > 0 && message.text.length <= 4000) {
        await deps.native.typeText(message.text)
      }
      return {}
    case 'key.tap':
      if (SHORTCUTS.has(message.key)) {
        if (message.key === 'screenshot') {
          const png = await deps.captureScreenshot()
          const item = await deps.shelf.addBuffer(`screenshot-${Date.now()}.png`, png, 'pc', 'image/png')
          return { screenshot: { id: item.id, name: item.name } }
        }
        await deps.native.tap(message.key)
      }
      return {}
    case 'key.combo':
      if (typeof message.combo === 'string' && message.combo.length > 0 && message.combo.length <= 40) {
        await deps.native.pressCombo(message.combo)
      }
      return {}
    case 'media':
      await deps.native.media(message.action)
      return {}
    case 'power':
      await deps.native.power(message.action)
      return {}
    case 'clipboard.push':
      if (typeof message.text === 'string') {
        deps.clipboard.push(message.text, true)
        return { clipboardText: deps.clipboard.current() }
      }
      return {}
    case 'clipboard.pull':
      deps.clipboard.captureFromSystem()
      return { clipboardText: deps.clipboard.current() }
    case 'shelf.list':
    case 'ping':
    case 'auth':
      return {}
    default:
      return {}
  }
}
