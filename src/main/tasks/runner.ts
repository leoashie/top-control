import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import os from 'node:os'
import type { BrowseFile, BrowseFolder, WindowInfo } from '../../shared/protocol'
import type { NativeController } from '../native/types'
import type { FileShelf } from '../server/shelf'
import { listLanIPv4 } from '../server/network'
import { isBrowseFolder, listRecentFiles, type FolderMap } from '../files/browse'

const execFileAsync = promisify(execFile)

export interface CommandResult {
  stdout: string
  stderr: string
  code: number
}

export interface TaskHost {
  platform: NodeJS.Platform
  native: NativeController
  shelf: FileShelf
  captureScreenshot: () => Promise<Buffer>
  tunnelUrl: () => string | null
  clipboardCurrent: () => string
  clipboardPush: (text: string) => void
  folders: FolderMap
  exec?: (command: string) => Promise<CommandResult>
}

export interface BuiltinResult {
  text: string
  imageId?: string
  imageName?: string
  windows?: WindowInfo[]
  files?: BrowseFile[]
}

const APP_ALIASES: Record<string, { win: string; other: string }> = {
  chrome: { win: 'chrome', other: 'google-chrome' },
  edge: { win: 'msedge', other: 'microsoft-edge' },
  vscode: { win: 'code', other: 'code' },
  code: { win: 'code', other: 'code' },
  notepad: { win: 'notepad', other: 'gedit' },
  calculator: { win: 'calc', other: 'gnome-calculator' },
  calc: { win: 'calc', other: 'gnome-calculator' },
  explorer: { win: 'explorer', other: 'xdg-open .' },
  files: { win: 'explorer', other: 'xdg-open .' },
  downloads: { win: 'explorer shell:Downloads', other: 'xdg-open ~/Downloads' },
  terminal: { win: 'wt', other: 'x-terminal-emulator' },
  powershell: { win: 'powershell', other: 'pwsh' },
  cmd: { win: 'cmd', other: 'x-terminal-emulator' },
  settings: { win: 'ms-settings:', other: 'gnome-control-center' },
  spotify: { win: 'spotify', other: 'spotify' },
  discord: { win: 'discord', other: 'discord' },
  whatsapp: { win: 'whatsapp', other: 'whatsapp' },
  youtube: { win: 'https://www.youtube.com', other: 'https://www.youtube.com' }
}

const KNOWN = [
  'cancel shutdown',
  'open youtube and search',
  'minimize all',
  'get clipboard',
  'volume down',
  'volume up',
  'screenshot',
  'brightness',
  'processes',
  'clipboard',
  'shutdown',
  'windows',
  'youtube',
  'restart',
  'unmute',
  'status',
  'system',
  'search',
  'google',
  'volume',
  'focus',
  'close',
  'files',
  'press',
  'sleep',
  'battery',
  'apps',
  'lock',
  'mute',
  'type',
  'copy',
  'kill',
  'open',
  'shell',
  'run',
  'ip'
]

export function parseBuiltinCommand(input: string): { name: string; arg: string } | null {
  const text = input.trim()
  if (!text) {
    return null
  }
  const lower = text.toLowerCase()
  for (const name of KNOWN) {
    if (lower === name || lower.startsWith(`${name} `)) {
      return { name, arg: text.slice(name.length).trim() }
    }
  }
  return null
}

async function defaultExec(platform: NodeJS.Platform, command: string): Promise<CommandResult> {
  try {
    if (platform === 'win32') {
      const { stdout, stderr } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', command], {
        timeout: 20000,
        windowsHide: true,
        maxBuffer: 1024 * 1024
      })
      return { stdout: String(stdout), stderr: String(stderr), code: 0 }
    }
    const { stdout, stderr } = await execFileAsync('sh', ['-lc', command], {
      timeout: 20000,
      maxBuffer: 1024 * 1024
    })
    return { stdout: String(stdout), stderr: String(stderr), code: 0 }
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; code?: number; message: string }
    return {
      stdout: String(err.stdout ?? ''),
      stderr: String(err.stderr ?? err.message),
      code: typeof err.code === 'number' ? err.code : 1
    }
  }
}

function looksLikeUrl(value: string): boolean {
  return /^https?:\/\//i.test(value) || /^[\w-]+\.[\w.-]+/.test(value)
}

async function openTarget(host: TaskHost, exec: (command: string) => Promise<CommandResult>, raw: string): Promise<string> {
  const alias = APP_ALIASES[raw.toLowerCase()]
  const target = alias ? (host.platform === 'win32' ? alias.win : alias.other) : raw
  if (looksLikeUrl(target) || target.startsWith('http') || target.startsWith('ms-settings:')) {
    const url = target.startsWith('http') || target.startsWith('ms-settings:') ? target : `https://${target}`
    if (host.platform === 'win32') {
      await exec(`Start-Process '${url.replace(/'/g, "''")}'`)
    } else {
      await exec(`xdg-open '${url.replace(/'/g, `'\\''`)}' >/dev/null 2>&1 || true`)
    }
    return `Opened ${url}`
  }
  if (host.platform === 'win32') {
    await exec(`Start-Process ${target}`)
  } else {
    await exec(`${target} >/dev/null 2>&1 || true`)
  }
  return `Opened ${raw}`
}

function formatWindows(windows: WindowInfo[]): string {
  if (windows.length === 0) {
    return 'No windowed apps found.'
  }
  return windows.map((item) => `${item.title} · ${item.process} · pid ${item.pid}`).join('\n')
}

function formatFiles(files: BrowseFile[]): string {
  if (files.length === 0) {
    return 'No files found.'
  }
  return files.map((item) => `${item.name} · ${Math.max(1, Math.round(item.size / 1024))} KB`).join('\n')
}

export async function runBuiltinCommand(input: string, host: TaskHost): Promise<BuiltinResult | null> {
  const parsed = parseBuiltinCommand(input)
  if (!parsed) {
    return null
  }
  const exec = host.exec ?? ((command: string) => defaultExec(host.platform, command))

  switch (parsed.name) {
    case 'screenshot': {
      const png = await host.captureScreenshot()
      const item = await host.shelf.addBuffer(`screenshot-${Date.now()}.png`, png, 'pc', 'image/png')
      return { text: `Screenshot saved as ${item.name}`, imageId: item.id, imageName: item.name }
    }
    case 'lock':
      await host.native.power('lock')
      return { text: 'Lock requested.' }
    case 'sleep':
      await host.native.power('sleep')
      return { text: 'Sleep requested.' }
    case 'restart':
      await host.native.power('restart')
      return { text: host.platform === 'win32' ? 'Restart scheduled in 5 seconds.' : 'Restart requested.' }
    case 'ip': {
      const ips = listLanIPv4()
      const tunnel = host.tunnelUrl()
      return {
        text: [`LAN: ${ips.join(', ') || '127.0.0.1'}`, tunnel ? `Internet: ${tunnel}` : 'Internet tunnel is off.'].join('\n')
      }
    }
    case 'status':
    case 'system': {
      const total = os.totalmem()
      const free = os.freemem()
      const usedPct = Math.round(((total - free) / total) * 100)
      const load = os.loadavg()[0] ?? 0
      const uptimeMin = Math.round(os.uptime() / 60)
      const battery = await runBuiltinCommand('battery', host)
      const ip = await runBuiltinCommand('ip', host)
      return {
        text: [
          `CPU load: ${load.toFixed(2)}`,
          `RAM: ${usedPct}% used (${Math.round((total - free) / 1024 / 1024)} / ${Math.round(total / 1024 / 1024)} MB)`,
          `Uptime: ${uptimeMin} min`,
          battery?.text,
          ip?.text
        ]
          .filter(Boolean)
          .join('\n')
      }
    }
    case 'battery': {
      if (host.platform === 'win32') {
        const result = await exec(
          'Get-CimInstance Win32_Battery | Select-Object EstimatedChargeRemaining, BatteryStatus | Format-List'
        )
        return { text: (result.stdout || result.stderr || 'No battery data').trim() }
      }
      return { text: `This PC is running on ${host.platform}. Battery details are available on Windows.` }
    }
    case 'windows':
    case 'apps': {
      const windows = await host.native.listWindows()
      return { text: formatWindows(windows), windows }
    }
    case 'processes': {
      if (host.platform === 'win32') {
        const result = await exec('Get-Process | Sort-Object CPU -Descending | Select-Object -First 25 ProcessName, Id, CPU | Format-Table -AutoSize')
        return { text: (result.stdout || result.stderr || 'No processes found').trim() }
      }
      const result = await exec('ps -eo pid,comm --sort=-pcpu | head -n 25')
      return { text: (result.stdout || result.stderr || 'No processes found').trim() }
    }
    case 'focus': {
      if (!parsed.arg) {
        return { text: 'Use focus <window or app name>.' }
      }
      const ok = await host.native.focusWindow(parsed.arg)
      return { text: ok ? `Focused ${parsed.arg}.` : `No window matched ${parsed.arg}.` }
    }
    case 'close':
    case 'kill': {
      if (!parsed.arg) {
        return { text: `Use ${parsed.name} <window or app name>.` }
      }
      const ok = await host.native.closeWindow(parsed.arg)
      return { text: ok ? `Closed ${parsed.arg}.` : `No window matched ${parsed.arg}.` }
    }
    case 'minimize all':
      await host.native.minimizeAll()
      return { text: 'Minimized all windows.' }
    case 'volume': {
      if (!parsed.arg) {
        return { text: 'Use volume <0-100>, volume up, or volume down.' }
      }
      const level = Number(parsed.arg)
      if (!Number.isFinite(level)) {
        return { text: 'Use volume <0-100>.' }
      }
      await host.native.setVolume(level)
      return { text: `Volume set to ${Math.max(0, Math.min(100, Math.round(level)))}.` }
    }
    case 'volume up':
      await host.native.media('volup')
      return { text: 'Volume up.' }
    case 'volume down':
      await host.native.media('voldown')
      return { text: 'Volume down.' }
    case 'mute':
      await host.native.setMuted(true)
      return { text: 'Muted.' }
    case 'unmute':
      await host.native.setMuted(false)
      return { text: 'Unmuted.' }
    case 'brightness': {
      const level = Number(parsed.arg)
      if (!Number.isFinite(level)) {
        return { text: 'Use brightness <0-100>.' }
      }
      await host.native.setBrightness(level)
      return { text: `Brightness set to ${Math.max(0, Math.min(100, Math.round(level)))}.` }
    }
    case 'type': {
      if (!parsed.arg) {
        return { text: 'Use type <text>.' }
      }
      await host.native.typeText(parsed.arg)
      return { text: `Typed ${parsed.arg.length} character(s).` }
    }
    case 'press': {
      if (!parsed.arg) {
        return { text: 'Use press <combo>, for example press ctrl+c.' }
      }
      await host.native.pressCombo(parsed.arg)
      return { text: `Pressed ${parsed.arg}.` }
    }
    case 'clipboard':
    case 'get clipboard': {
      const text = host.clipboardCurrent()
      return { text: text || 'Clipboard is empty.' }
    }
    case 'copy': {
      if (!parsed.arg) {
        return { text: 'Use copy <text>.' }
      }
      host.clipboardPush(parsed.arg)
      return { text: 'Copied to the PC clipboard.' }
    }
    case 'files': {
      const folder = (parsed.arg || 'downloads').toLowerCase()
      if (!isBrowseFolder(folder)) {
        return { text: 'Use files downloads, files desktop, or files documents.' }
      }
      const files = await listRecentFiles(host.folders, folder as BrowseFolder)
      return { text: formatFiles(files), files }
    }
    case 'shutdown': {
      const minutes = parsed.arg ? Number(parsed.arg) : 0
      if (!Number.isFinite(minutes) || minutes < 0) {
        return { text: 'Use shutdown or shutdown <minutes>.' }
      }
      if (host.platform === 'win32') {
        const seconds = Math.round(minutes * 60)
        const result = await exec(`shutdown /s /t ${seconds}`)
        return { text: (result.stdout || result.stderr || `Shutdown scheduled in ${minutes} minute(s).`).trim() }
      }
      return { text: `Shutdown is only scheduled on Windows. Requested delay: ${minutes} minute(s).` }
    }
    case 'cancel shutdown': {
      if (host.platform === 'win32') {
        const result = await exec('shutdown /a')
        return { text: (result.stdout || result.stderr || 'Shutdown cancelled.').trim() }
      }
      return { text: 'No Windows shutdown to cancel.' }
    }
    case 'shell':
    case 'run': {
      if (!parsed.arg) {
        return { text: 'Add a command, for example: shell Get-Date' }
      }
      const result = await exec(parsed.arg)
      const output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n')
      return { text: output || `(exit ${result.code})` }
    }
    case 'google':
    case 'search': {
      if (!parsed.arg) {
        return { text: 'Use google <query> or search <query>.' }
      }
      const url = `https://www.google.com/search?q=${encodeURIComponent(parsed.arg)}`
      return { text: await openTarget(host, exec, url) }
    }
    case 'youtube':
    case 'open youtube and search': {
      const url = parsed.arg
        ? `https://www.youtube.com/results?search_query=${encodeURIComponent(parsed.arg)}`
        : 'https://www.youtube.com'
      return { text: await openTarget(host, exec, url) }
    }
    case 'open': {
      if (!parsed.arg) {
        return { text: 'Use open <url or app>, for example open chrome or open https://youtube.com' }
      }
      return { text: await openTarget(host, exec, parsed.arg) }
    }
    default:
      return null
  }
}

export const UNRECOGNIZED_HELP =
  'I can run built-in commands such as open chrome, google cats, youtube lofi, screenshot, windows, focus chrome, volume 40, type hello, press ctrl+c, clipboard, files downloads, status, lock, and ip. For anything else, prefix it with shell, or add a free API key / Ollama in Settings.'
