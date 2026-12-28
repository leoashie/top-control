import { createServer as createNetServer } from 'node:net'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import QRCode from 'qrcode'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  APP_VERSION,
  DEFAULT_PORT,
  type HubState,
  type ServerMessage,
  type UpdateInfo
} from '../shared/protocol'
import { checkForUpdates } from './updater'
import { ClipboardHistory, MemoryClipboard, type ClipboardAdapter } from './clipboard/history'
import { createNativeController } from './native'
import type { NativeController } from './native/types'
import { dispatchCommand, parseClientMessage } from './server/dispatch'
import { createHttpServer } from './server/http'
import { buildLanUrls, listLanIPv4 } from './server/network'
import { PairingService } from './server/pairing'
import { FileShelf } from './server/shelf'
import { defaultFolders, type FolderMap } from './files/browse'
import { AiSettingsStore, type AiSettings } from './tasks/settings'
import { TaskService } from './tasks/service'
import { QuickTunnel } from './tunnel'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface RuntimeOptions {
  port?: number
  host?: string
  phoneRoot: string
  shelfDir?: string
  userDataDir?: string
  clipboard?: ClipboardAdapter
  native?: NativeController
  captureScreenshot?: () => Promise<Buffer>
  platform?: NodeJS.Platform
  folders?: FolderMap
  openAtLogin?: boolean
}

export interface NotchRuntime {
  pairing: PairingService
  shelf: FileShelf
  clipboard: ClipboardHistory
  native: NativeController
  tasks: TaskService
  port: number
  getState: () => Promise<HubState>
  rotatePin: () => Promise<HubState>
  disconnect: () => Promise<HubState>
  addPcFiles: (paths: string[]) => Promise<HubState>
  copyClipboard: (id: string) => Promise<HubState>
  pushClipboardToPhone: (id?: string) => Promise<HubState>
  runControl: (kind: 'media' | 'power', action: string) => Promise<HubState>
  setInternet: (enabled: boolean) => Promise<HubState>
  saveAi: (next: Partial<AiSettings>) => Promise<HubState>
  runTask: (text: string) => Promise<HubState>
  stopTask: () => Promise<HubState>
  setOpenAtLogin: (enabled: boolean) => Promise<HubState>
  checkUpdate: () => Promise<HubState>
  close: () => Promise<void>
  onChange: (listener: () => void) => () => void
}

async function findPort(preferred: number, host: string): Promise<number> {
  const tryPort = (port: number) =>
    new Promise<number>((resolve, reject) => {
      const server = createNetServer()
      server.once('error', reject)
      server.listen(port, host, () => {
        const address = server.address()
        const chosen = typeof address === 'object' && address ? address.port : port
        server.close(() => resolve(chosen))
      })
    })
  try {
    return await tryPort(preferred)
  } catch {
    return tryPort(0)
  }
}

export async function createRuntime(options: RuntimeOptions): Promise<NotchRuntime> {
  const host = options.host ?? '0.0.0.0'
  const preferred = options.port ?? DEFAULT_PORT
  const port = preferred === 0 ? await findPort(0, host) : await findPort(preferred, host)
  const pairing = new PairingService()
  const clipboard = new ClipboardHistory(options.clipboard ?? new MemoryClipboard())
  const native = options.native ?? (await createNativeController(options.platform))
  const shelfDir = options.shelfDir ?? (await mkdtemp(join(tmpdir(), 'notchremote-shelf-')))
  const userDataDir = options.userDataDir ?? (await mkdtemp(join(tmpdir(), 'topcontrol-data-')))
  const shelf = new FileShelf(shelfDir)
  await shelf.init()
  const ai = new AiSettingsStore(join(userDataDir, 'ai-settings.json'))
  await ai.init()
  const folders = options.folders ?? defaultFolders()
  let openAtLogin = Boolean(options.openAtLogin)
  let updateInfo: UpdateInfo | undefined

  const openPath = async (filePath: string) => {
    const platform = options.platform ?? process.platform
    const run =
      platform === 'win32'
        ? execFileAsync('powershell.exe', ['-NoProfile', '-Command', `Start-Process '${filePath.replace(/'/g, "''")}'`], {
            timeout: 8000,
            windowsHide: true
          })
        : execFileAsync('xdg-open', [filePath], { timeout: 8000 })
    await run.catch(() => undefined)
  }

  const listeners = new Set<() => void>()
  const sockets = new Set<WebSocket>()
  let lastAction: string | null = native.mocked ? 'Linux mock input is active' : null

  const notify = () => {
    for (const listener of listeners) {
      listener()
    }
  }

  const broadcast = (message: ServerMessage) => {
    const payload = JSON.stringify(message)
    for (const socket of sockets) {
      if (socket.readyState === socket.OPEN) {
        socket.send(payload)
      }
    }
  }

  const captureScreenshot =
    options.captureScreenshot ??
    (async () => {
      return native.screenshot()
    })

  const tunnel = new QuickTunnel(join(userDataDir, 'bin'), notify, options.platform ?? process.platform)

  const tasks = new TaskService(
    {
      platform: options.platform ?? process.platform,
      native,
      shelf,
      captureScreenshot,
      tunnelUrl: () => tunnel.getState().url,
      clipboardCurrent: () => {
        clipboard.captureFromSystem()
        return clipboard.current()
      },
      clipboardPush: (text: string) => {
        clipboard.push(text, true)
      },
      folders
    },
    ai,
    (event) => {
      broadcast({ type: 'task.event', event })
      if (event.imageUrl) {
        broadcast({ type: 'shelf', items: shelf.list() })
      }
      notify()
    }
  )

  const http = createHttpServer({
    pairing,
    shelf,
    clipboard,
    phoneRoot: options.phoneRoot,
    captureScreenshot,
    folders,
    openPath,
    tasks,
    ai: {
      publicView: () => ai.publicView(),
      save: (next) => ai.save(next)
    },
    getStatus: () => ({
      platform: options.platform ?? process.platform,
      mockNative: native.mocked,
      ai: ai.publicView(),
      openAtLogin,
      update: updateInfo
    }),
    checkUpdate: async () => {
      updateInfo = await checkForUpdates(APP_VERSION)
      notify()
      return updateInfo
    },
    onShelfChanged: () => {
      broadcast({ type: 'shelf', items: shelf.list() })
      notify()
    },
    onClipboardChanged: () => {
      broadcast({ type: 'clipboard', text: clipboard.current(), history: clipboard.list() })
      notify()
    }
  })

  const wss = new WebSocketServer({ noServer: true })

  http.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== '/ws') {
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req)
    })
  })

  wss.on('connection', (ws, req) => {
    sockets.add(ws)
    let authed = false
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const querySession = url.searchParams.get('session')

    const accept = (session: string | null) => {
      const record = pairing.validateSession(session)
      if (!record) {
        ws.send(JSON.stringify({ type: 'auth.error', error: 'Pairing required' } satisfies ServerMessage))
        return false
      }
      authed = true
      ws.send(JSON.stringify({ type: 'auth.ok', device: record.device } satisfies ServerMessage))
      ws.send(JSON.stringify({ type: 'shelf', items: shelf.list() } satisfies ServerMessage))
      ws.send(
        JSON.stringify({
          type: 'clipboard',
          text: clipboard.current(),
          history: clipboard.list()
        } satisfies ServerMessage)
      )
      ws.send(JSON.stringify({ type: 'task.log', events: tasks.list() } satisfies ServerMessage))
      notify()
      return true
    }

    if (querySession) {
      accept(querySession)
    }

    ws.on('message', async (data) => {
      const message = parseClientMessage(String(data))
      if (!message) {
        ws.send(JSON.stringify({ type: 'error', error: 'Invalid message' } satisfies ServerMessage))
        return
      }
      if (message.type === 'auth') {
        accept(message.session)
        return
      }
      if (message.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' } satisfies ServerMessage))
        return
      }
      if (!authed) {
        ws.send(JSON.stringify({ type: 'auth.error', error: 'Pairing required' } satisfies ServerMessage))
        return
      }
      try {
        if (message.type === 'task.run') {
          lastAction = 'task.run'
          void tasks.run(String(message.text ?? ''))
          notify()
          return
        }
        if (message.type === 'task.stop') {
          tasks.stop()
          lastAction = 'task.stop'
          notify()
          return
        }
        const result = await dispatchCommand(message, { native, clipboard, shelf, captureScreenshot })
        lastAction = message.type
        if (result.clipboardText !== undefined) {
          broadcast({ type: 'clipboard', text: result.clipboardText, history: clipboard.list() })
        }
        if (result.screenshot) {
          broadcast({ type: 'screenshot', id: result.screenshot.id, name: result.screenshot.name })
          broadcast({ type: 'shelf', items: shelf.list() })
        }
        if (message.type === 'shelf.list') {
          ws.send(JSON.stringify({ type: 'shelf', items: shelf.list() } satisfies ServerMessage))
        }
        notify()
      } catch (error) {
        ws.send(
          JSON.stringify({
            type: 'error',
            error: error instanceof Error ? error.message : 'Command failed'
          } satisfies ServerMessage)
        )
      }
    })

    ws.on('close', () => {
      sockets.delete(ws)
      notify()
    })
  })

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject)
    http.listen(port, host, () => resolve())
  })

  const pinTimer = setInterval(() => {
    if (pairing.rotateIfNeeded()) {
      notify()
    }
    const captured = clipboard.captureFromSystem()
    if (captured) {
      broadcast({ type: 'clipboard', text: clipboard.current(), history: clipboard.list() })
      notify()
    }
  }, 800)

  const getState = async (): Promise<HubState> => {
    pairing.rotateIfNeeded()
    const tunnelState = tunnel.getState()
    const lanUrls = buildLanUrls(port, pairing.pin)
    const publicUrl = tunnelState.url ? `${tunnelState.url}/?pin=${pairing.pin}` : null
    const urls = publicUrl ? [publicUrl, ...lanUrls] : lanUrls
    const qrDataUrl = await QRCode.toDataURL(urls[0] ?? `http://127.0.0.1:${port}/?pin=${pairing.pin}`, {
      margin: 1,
      width: 240,
      color: { dark: '#0b0b0d', light: '#f4f1ea' }
    })
    const ips = listLanIPv4()
    return {
      version: APP_VERSION,
      pin: pairing.pin,
      pinExpiresAt: pairing.pinExpiresAt,
      urls,
      qrDataUrl,
      port,
      hostHint: ips[0] ?? '127.0.0.1',
      connected: pairing.getConnected(),
      clipboard: clipboard.list(),
      shelf: shelf.list(),
      platform: options.platform ?? process.platform,
      mockNative: native.mocked,
      lastAction,
      internetEnabled: tunnelState.enabled,
      internetStatus: tunnelState.status,
      internetUrl: publicUrl,
      internetError: tunnelState.error,
      tasks: tasks.list(),
      ai: ai.publicView(),
      openAtLogin,
      update: updateInfo
    }
  }

  if (!process.env.VITEST) {
    void checkForUpdates(APP_VERSION).then((info) => {
      updateInfo = info
      notify()
    })
  }

  return {
    pairing,
    shelf,
    clipboard,
    native,
    tasks,
    port,
    getState,
    rotatePin: async () => {
      pairing.rotate()
      notify()
      return getState()
    },
    disconnect: async () => {
      pairing.disconnect()
      broadcast({ type: 'kicked' })
      for (const socket of sockets) {
        socket.close()
      }
      notify()
      return getState()
    },
    addPcFiles: async (paths: string[]) => {
      for (const filePath of paths) {
        await shelf.addFromPath(filePath, 'pc')
      }
      broadcast({ type: 'shelf', items: shelf.list() })
      notify()
      return getState()
    },
    copyClipboard: async (id: string) => {
      clipboard.copy(id)
      notify()
      return getState()
    },
    pushClipboardToPhone: async (id?: string) => {
      if (id) {
        clipboard.copy(id)
      } else {
        clipboard.captureFromSystem()
      }
      broadcast({ type: 'clipboard', text: clipboard.current(), history: clipboard.list() })
      lastAction = 'clipboard.pushPhone'
      notify()
      return getState()
    },
    runControl: async (kind, action) => {
      if (kind === 'media') {
        await native.media(action as 'playpause' | 'next' | 'prev' | 'volup' | 'voldown' | 'mute')
      } else {
        await native.power(action as 'lock' | 'sleep')
      }
      lastAction = `${kind}.${action}`
      notify()
      return getState()
    },
    setInternet: async (enabled: boolean) => {
      if (enabled) {
        await tunnel.start(port)
      } else {
        await tunnel.stop()
      }
      lastAction = enabled ? 'internet.on' : 'internet.off'
      notify()
      return getState()
    },
    saveAi: async (next) => {
      await ai.save(next)
      lastAction = 'ai.save'
      notify()
      return getState()
    },
    runTask: async (text: string) => {
      lastAction = 'task.run'
      await tasks.run(text)
      notify()
      return getState()
    },
    stopTask: async () => {
      tasks.stop()
      lastAction = 'task.stop'
      notify()
      return getState()
    },
    setOpenAtLogin: async (enabled: boolean) => {
      openAtLogin = Boolean(enabled)
      lastAction = enabled ? 'login.on' : 'login.off'
      notify()
      return getState()
    },
    checkUpdate: async () => {
      updateInfo = await checkForUpdates(APP_VERSION)
      notify()
      return getState()
    },
    close: async () => {
      clearInterval(pinTimer)
      await tunnel.stop()
      for (const socket of sockets) {
        socket.close()
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()))
      await new Promise<void>((resolve, reject) => http.close((error) => (error ? reject(error) : resolve())))
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}
