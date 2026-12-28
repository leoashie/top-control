import { app, BrowserWindow, clipboard, desktopCapturer, ipcMain, nativeImage, screen, Tray, Menu } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ClipboardAdapter } from './clipboard/history'
import { createSolidPng } from './native/mock'
import { resolvePhoneRoot } from './paths'
import { createRuntime, type NotchRuntime } from './runtime'
import { getWindowsStartup, setWindowsStartup } from './startup'

const COLLAPSED = { width: 214, height: 42 }
const EXPANDED = { width: 420, height: 640 }

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let runtime: NotchRuntime | null = null
let expanded = false

class ElectronClipboard implements ClipboardAdapter {
  readText(): string {
    return clipboard.readText()
  }

  writeText(text: string): void {
    clipboard.writeText(text)
  }
}

async function captureScreenshot(): Promise<Buffer> {
  const display = screen.getPrimaryDisplay()
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor)
    }
  })
  const shot = sources[0]?.thumbnail
  if (!shot || shot.isEmpty()) {
    return createSolidPng(320, 180, [18, 18, 22])
  }
  return shot.toPNG()
}

function positionWindow(win: BrowserWindow, size: { width: number; height: number }): void {
  const display = screen.getPrimaryDisplay()
  const x = Math.round(display.workArea.x + (display.workArea.width - size.width) / 2)
  const y = display.workArea.y + 8
  win.setBounds({ x, y, width: size.width, height: size.height }, false)
}

function resolveTrayIcon(): Electron.NativeImage {
  const mainDir = fileURLToPath(new URL('.', import.meta.url))
  const candidates = [
    join(process.resourcesPath ?? '', 'icon.png'),
    join(app.getAppPath(), 'build', 'icon.png'),
    join(mainDir, '../../build/icon.png'),
    join(process.cwd(), 'build', 'icon.png'),
    join(resolvePhoneRoot({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, mainDir }), 'icon-192.png')
  ]
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      const image = nativeImage.createFromPath(candidate)
      if (!image.isEmpty()) {
        return image.resize({ width: 18, height: 18 })
      }
    }
  }
  return nativeImage.createFromBuffer(createSolidPng(16, 16, [80, 220, 160]))
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: COLLAPSED.width,
    height: COLLAPSED.height,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(fileURLToPath(new URL('.', import.meta.url)), '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  positionWindow(win, COLLAPSED)

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(fileURLToPath(new URL('.', import.meta.url)), '../renderer/index.html'))
  }

  win.once('ready-to-show', () => {
    win.showInactive()
  })

  return win
}

async function broadcastState(): Promise<void> {
  if (!runtime || !mainWindow) {
    return
  }
  const state = await runtime.getState()
  mainWindow.webContents.send('hub:state', state)
}

function showNotch(): void {
  if (!mainWindow) {
    return
  }
  mainWindow.showInactive()
}

function hideNotch(): void {
  mainWindow?.hide()
}

function toggleNotch(): void {
  if (!mainWindow) {
    return
  }
  if (mainWindow.isVisible()) {
    hideNotch()
  } else {
    showNotch()
  }
}

async function openPairTab(): Promise<void> {
  if (!mainWindow) {
    return
  }
  expanded = true
  positionWindow(mainWindow, EXPANDED)
  showNotch()
  mainWindow.webContents.send('hub:openTab', 'pair')
  await windowSetExpanded(true)
}

async function windowSetExpanded(next: boolean): Promise<boolean> {
  expanded = Boolean(next)
  if (mainWindow) {
    positionWindow(mainWindow, expanded ? EXPANDED : COLLAPSED)
  }
  return expanded
}

let cachedOpenAtLogin = false

async function applyOpenAtLogin(enabled: boolean): Promise<void> {
  cachedOpenAtLogin = enabled
  await setWindowsStartup(enabled, process.platform, process.execPath)
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath
    })
  } catch {
    // ignore on platforms without login item API
  }
  await runtime?.setOpenAtLogin(enabled)
  refreshTrayMenu()
  await broadcastState()
}

function refreshTrayMenu(): void {
  if (!tray) {
    return
  }
  const openAtLogin = cachedOpenAtLogin
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: mainWindow?.isVisible() ? 'Hide Notch' : 'Show Notch',
        click: () => toggleNotch()
      },
      {
        label: 'Open Pair Tab',
        click: () => {
          void openPairTab()
        }
      },
      {
        label: 'Start with Windows',
        type: 'checkbox',
        checked: openAtLogin,
        click: (item) => {
          void applyOpenAtLogin(item.checked)
        }
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => app.quit()
      }
    ])
  )
}

function createTray(): void {
  tray = new Tray(resolveTrayIcon())
  tray.setToolTip('Top Control')
  tray.on('click', () => toggleNotch())
  refreshTrayMenu()
}

async function boot(): Promise<void> {
  const mainDir = fileURLToPath(new URL('.', import.meta.url))
  const regLogin = await getWindowsStartup(process.platform)
  const login = app.getLoginItemSettings()
  cachedOpenAtLogin = regLogin || Boolean(login.openAtLogin)
  runtime = await createRuntime({
    phoneRoot: resolvePhoneRoot({
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      mainDir
    }),
    shelfDir: join(app.getPath('userData'), 'shelf'),
    userDataDir: app.getPath('userData'),
    clipboard: new ElectronClipboard(),
    captureScreenshot,
    openAtLogin: cachedOpenAtLogin
  })

  runtime.onChange(() => {
    void broadcastState()
  })

  mainWindow = createWindow()
  createTray()

  ipcMain.handle('hub:getState', async () => runtime?.getState())
  ipcMain.handle('hub:rotatePin', async () => runtime?.rotatePin())
  ipcMain.handle('hub:disconnect', async () => runtime?.disconnect())
  ipcMain.handle('hub:addFiles', async (_event, paths: string[]) => runtime?.addPcFiles(paths))
  ipcMain.handle('hub:copyClipboard', async (_event, id: string) => runtime?.copyClipboard(id))
  ipcMain.handle('hub:pushClipboard', async (_event, id?: string) => runtime?.pushClipboardToPhone(id))
  ipcMain.handle('hub:control', async (_event, kind: 'media' | 'power', action: string) =>
    runtime?.runControl(kind, action)
  )
  ipcMain.handle('hub:setInternet', async (_event, enabled: boolean) => runtime?.setInternet(Boolean(enabled)))
  ipcMain.handle('hub:saveAi', async (_event, next: { endpoint?: string; apiKey?: string; model?: string }) =>
    runtime?.saveAi(next ?? {})
  )
  ipcMain.handle('hub:runTask', async (_event, text: string) => runtime?.runTask(String(text ?? '')))
  ipcMain.handle('hub:stopTask', async () => runtime?.stopTask())
  ipcMain.handle('hub:setOpenAtLogin', async (_event, enabled: boolean) => {
    await applyOpenAtLogin(Boolean(enabled))
    return runtime?.getState()
  })
  ipcMain.handle('hub:checkUpdate', async () => runtime?.checkUpdate())
  ipcMain.handle('hub:setExpanded', (_event, next: boolean) => windowSetExpanded(next))
  ipcMain.handle('hub:quit', () => {
    app.quit()
  })

  setInterval(() => {
    void broadcastState()
    refreshTrayMenu()
  }, 1000)
}

app.whenReady().then(() => {
  void boot()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  void runtime?.close()
})
