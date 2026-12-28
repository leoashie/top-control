import { execFile } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import os from 'node:os'
import type { BrowseFile, BrowseFolder, WindowInfo } from '../../shared/protocol'
import type { NativeController } from '../native/types'
import type { FileShelf } from '../server/shelf'
import { listLanIPv4 } from '../server/network'
import { isBrowseFolder, listRecentFiles, type FolderMap } from '../files/browse'
import { openWindowsQuery, type LaunchCandidate } from './launcher'
import { rankCandidates } from './match'
import { formatUiSummary } from '../native/ui-match'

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
  discover?: () => Promise<LaunchCandidate[]>
}

export interface BuiltinResult {
  text: string
  ok?: boolean
  imageId?: string
  imageName?: string
  windows?: WindowInfo[]
  files?: BrowseFile[]
}

const KNOWN = [
  'double click at',
  'right click at',
  'inspect ui',
  'click ui',
  'type ui',
  'click at',
  'wait',
  'cancel shutdown',
  'open youtube and search',
  'empty recycle bin',
  'search files',
  'find file',
  'minimize all',
  'show desktop',
  'get clipboard',
  'brightness down',
  'brightness up',
  'volume down',
  'volume up',
  'right click',
  'scroll down',
  'scroll up',
  'play pause',
  'play/pause',
  'next song',
  'prev song',
  'previous song',
  'list apps',
  'screenshot',
  'brightness',
  'processes',
  'clipboard',
  'shutdown',
  'previous',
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
  'pause',
  'paste',
  'apps',
  'lock',
  'mute',
  'type',
  'copy',
  'kill',
  'open',
  'shell',
  'powershell',
  'install',
  'find',
  'play',
  'next',
  'prev',
  'skip',
  'click',
  'wifi',
  'disk',
  'storage',
  'uptime',
  'run',
  'ip'
]

function rewriteNatural(input: string): string {
  let text = input.trim().replace(/[.!?]+$/, '')
  text = text.replace(/^(please|can you|could you|would you)\s+/i, '')
  const lower = text.toLowerCase()
  const map: [RegExp, string][] = [
    [/^(launch|start|open up)\s+/i, 'open '],
    [/^show desktop$/i, 'minimize all'],
    [/^play\s*\/\s*pause$/i, 'play pause'],
    [/^(skip|next track|next song)$/i, 'next'],
    [/^(previous|prev track|previous song|prev song)$/i, 'prev'],
    [/^list apps$/i, 'apps'],
    [/^find file\s+/i, 'find '],
    [/^search files\s+/i, 'find '],
    [/^storage$/i, 'disk'],
    [/^powershell\s+/i, 'run '],
    [/^(inspect screen|inspect window|ui tree|ui elements)$/i, 'inspect ui']
  ]
  for (const [pattern, replacement] of map) {
    if (pattern.test(lower) || pattern.test(text)) {
      text = text.replace(pattern, replacement)
      break
    }
  }
  return text.trim()
}

export function parseBuiltinCommand(input: string): { name: string; arg: string } | null {
  const text = rewriteNatural(input)
  if (!text) {
    return null
  }
  const lower = text.toLowerCase()
  for (const name of KNOWN) {
    if (lower === name || lower.startsWith(name + ' ')) {
      return { name, arg: text.slice(name.length).trim() }
    }
  }
  return null
}

async function defaultExec(platform: NodeJS.Platform, command: string): Promise<CommandResult> {
  try {
    if (platform === 'win32') {
      const { stdout, stderr } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', command], {
        timeout: 120000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024
      })
      return { stdout: String(stdout), stderr: String(stderr), code: 0 }
    }
    const { stdout, stderr } = await execFileAsync('sh', ['-lc', command], {
      timeout: 120000,
      maxBuffer: 4 * 1024 * 1024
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

function firstLine(result: CommandResult): string {
  return (result.stderr || result.stdout || 'command failed').trim().split(/\r?\n/).filter(Boolean)[0]?.slice(0, 240) ?? 'command failed'
}

async function openTarget(host: TaskHost, exec: (command: string) => Promise<CommandResult>, raw: string): Promise<BuiltinResult> {
  if (host.platform === 'win32') {
    const outcome = await openWindowsQuery(raw, host.exec ? exec : undefined, host.discover)
    return { text: outcome.message, ok: outcome.ok }
  }
  const target = raw
  if (looksLikeUrl(target) || target.startsWith('http')) {
    const url = target.startsWith('http') ? target : 'https://' + target
    const result = await exec("xdg-open '" + url.replace(/'/g, "'\\''") + "' >/dev/null 2>&1")
    if (result.code !== 0) {
      return { text: "Couldn't open " + url + ': ' + firstLine(result), ok: false }
    }
    return { text: 'Opened ' + url, ok: true }
  }
  const result = await exec(target + ' >/dev/null 2>&1')
  if (result.code !== 0) {
    return { text: 'Couldn\'t find an app or file matching "' + raw + '".', ok: false }
  }
  return { text: 'Opened ' + raw, ok: true }
}

function formatWindows(windows: WindowInfo[]): string {
  if (windows.length === 0) {
    return 'No windowed apps found.'
  }
  return windows.map((item) => item.title + ' · ' + item.process + ' · pid ' + item.pid).join('\n')
}

function formatFiles(files: BrowseFile[]): string {
  if (files.length === 0) {
    return 'No files found.'
  }
  return files.map((item) => item.name + ' · ' + Math.max(1, Math.round(item.size / 1024)) + ' KB').join('\n')
}

async function walkFiles(dir: string, depth: number, out: string[]): Promise<void> {
  if (depth < 0 || out.length > 4000) return
  let entries: string[] = []
  try {
    entries = await readdir(dir)
  } catch {
    return
  }
  for (const name of entries) {
    const full = join(dir, name)
    try {
      const info = await stat(full)
      if (info.isDirectory()) {
        await walkFiles(full, depth - 1, out)
      } else {
        out.push(full)
      }
    } catch {
      // skip unreadable entries
    }
  }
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
      const item = await host.shelf.addBuffer('screenshot-' + Date.now() + '.png', png, 'pc', 'image/png')
      return { text: 'Screenshot saved as ' + item.name, imageId: item.id, imageName: item.name, ok: true }
    }
    case 'lock':
      try {
        await host.native.power('lock')
        return { text: 'Locked the PC.', ok: true }
      } catch (error) {
        return { text: "Couldn't lock the PC: " + (error instanceof Error ? error.message : 'unknown error'), ok: false }
      }
    case 'sleep':
      try {
        await host.native.power('sleep')
        return { text: 'Sleep requested.', ok: true }
      } catch (error) {
        return { text: "Couldn't sleep the PC: " + (error instanceof Error ? error.message : 'unknown error'), ok: false }
      }
    case 'restart': {
      if (host.platform !== 'win32') {
        return { text: 'Restart is only available on Windows.', ok: false }
      }
      const result = await exec('shutdown /r /t 5')
      if (result.code !== 0) return { text: "Couldn't schedule restart: " + firstLine(result), ok: false }
      return { text: 'Restart scheduled in 5 seconds.', ok: true }
    }
    case 'ip': {
      const ips = listLanIPv4()
      const tunnel = host.tunnelUrl()
      return {
        text: ['LAN: ' + (ips.join(', ') || '127.0.0.1'), tunnel ? 'Internet: ' + tunnel : 'Internet tunnel is off.'].join('\n')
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
          'CPU load: ' + load.toFixed(2),
          'RAM: ' + usedPct + '% used (' + Math.round((total - free) / 1024 / 1024) + ' / ' + Math.round(total / 1024 / 1024) + ' MB)',
          'Uptime: ' + uptimeMin + ' min',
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
        if (result.code !== 0) return { text: "Couldn't read battery: " + firstLine(result), ok: false }
        return { text: (result.stdout || 'No battery data').trim() }
      }
      return { text: 'This PC is running on ' + host.platform + '. Battery details are available on Windows.' }
    }
    case 'windows': {
      const windows = await host.native.listWindows()
      return { text: formatWindows(windows), windows }
    }
    case 'apps':
    case 'list apps': {
      if (host.platform !== 'win32' && !host.discover) {
        return { text: 'Installed app listing is available on Windows.', ok: false }
      }
      let candidates: LaunchCandidate[] = []
      if (host.discover) {
        candidates = await host.discover()
      } else {
        const { DISCOVERY_SCRIPT } = await import('./launcher')
        const result = await exec(DISCOVERY_SCRIPT)
        try {
          const parsed = JSON.parse(result.stdout.trim() || '[]') as LaunchCandidate | LaunchCandidate[]
          candidates = Array.isArray(parsed) ? parsed : [parsed]
        } catch {
          candidates = []
        }
      }
      const names = [...new Set(candidates.filter((item) => item.kind !== 'downloads').map((item) => item.name))].sort((a, b) =>
        a.localeCompare(b)
      )
      const filtered = parsed.arg
        ? rankCandidates(parsed.arg, names.map((name) => ({ name }))).map((item) => item.candidate.name)
        : names
      if (filtered.length === 0) {
        return { text: parsed.arg ? 'No installed apps matched "' + parsed.arg + '".' : 'No installed apps found.', ok: false }
      }
      return { text: filtered.slice(0, 25).join('\n'), ok: true }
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
        return { text: 'Use focus <window or app name>.', ok: false }
      }
      const ok = await host.native.focusWindow(parsed.arg)
      return { text: ok ? 'Focused ' + parsed.arg + '.' : 'No window matched ' + parsed.arg + '.', ok }
    }
    case 'close': {
      if (!parsed.arg) {
        return { text: 'Use close <window or app name>.', ok: false }
      }
      const ok = await host.native.closeWindow(parsed.arg)
      return { text: ok ? 'Closed ' + parsed.arg + '.' : 'No window matched ' + parsed.arg + '.', ok }
    }
    case 'kill': {
      if (!parsed.arg) {
        return { text: 'Use kill <process name>.', ok: false }
      }
      if (host.platform !== 'win32') {
        return { text: 'kill is only available on Windows.', ok: false }
      }
      const name = parsed.arg.replace(/\.exe$/i, '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim()
      const result = await exec(
        "$n = " +
          "'" + name.replace(/'/g, "''") + "'" +
          "; $p = Get-Process -Name $n -ErrorAction SilentlyContinue; if (-not $p) { $p = Get-Process | Where-Object { $_.ProcessName -like ('*' + $n + '*') -or $_.MainWindowTitle -like ('*' + $n + '*') } }; if (-not $p) { Write-Output 'NOTFOUND'; exit 2 }; $p | Stop-Process -Force -ErrorAction Stop; Start-Sleep -Milliseconds 400; $left = Get-Process -Id ($p | Select-Object -ExpandProperty Id) -ErrorAction SilentlyContinue; if ($left) { Write-Output 'STILLRUNNING'; exit 3 }; Write-Output ('KILLED ' + (($p | Select-Object -ExpandProperty ProcessName | Select-Object -Unique) -join ', '))"
      )
      const out = (result.stdout + '\n' + result.stderr).trim()
      if (result.code !== 0 || /NOTFOUND/.test(out)) {
        return { text: 'Couldn\'t find a running process matching "' + parsed.arg + '".', ok: false }
      }
      if (/STILLRUNNING/.test(out)) {
        return { text: 'Tried to stop "' + parsed.arg + '" but it is still running.', ok: false }
      }
      return { text: out.replace(/^KILLED\s*/, 'Stopped ') + '.', ok: true }
    }
    case 'minimize all':
    case 'show desktop':
      await host.native.minimizeAll()
      return { text: 'Minimized all windows.', ok: true }
    case 'volume': {
      if (!parsed.arg) {
        return { text: 'Use volume <0-100>, volume up, or volume down.', ok: false }
      }
      const level = Number(parsed.arg)
      if (!Number.isFinite(level)) {
        return { text: 'Use volume <0-100>.', ok: false }
      }
      await host.native.setVolume(level)
      return { text: 'Volume set to ' + Math.max(0, Math.min(100, Math.round(level))) + '.', ok: true }
    }
    case 'volume up':
      await host.native.media('volup')
      return { text: 'Volume up.', ok: true }
    case 'volume down':
      await host.native.media('voldown')
      return { text: 'Volume down.', ok: true }
    case 'mute':
      await host.native.setMuted(true)
      return { text: 'Muted.', ok: true }
    case 'unmute':
      await host.native.setMuted(false)
      return { text: 'Unmuted.', ok: true }
    case 'play':
    case 'pause':
    case 'play pause':
    case 'play/pause':
      await host.native.media('playpause')
      return { text: 'Toggled play/pause.', ok: true }
    case 'next':
    case 'next song':
    case 'skip':
      await host.native.media('next')
      return { text: 'Next track.', ok: true }
    case 'prev':
    case 'previous':
    case 'prev song':
    case 'previous song':
      await host.native.media('prev')
      return { text: 'Previous track.', ok: true }
    case 'brightness':
    case 'brightness up':
    case 'brightness down': {
      if (host.platform !== 'win32') {
        return { text: 'Brightness control is only available on Windows.', ok: false }
      }
      let level: number | null = null
      if (parsed.name === 'brightness') {
        level = Number(parsed.arg)
        if (!Number.isFinite(level)) return { text: 'Use brightness <0-100>.', ok: false }
      }
      const current = await exec('(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness).CurrentBrightness')
      if (parsed.name !== 'brightness') {
        const now = Number(String(current.stdout).trim())
        if (!Number.isFinite(now)) return { text: "Couldn't read brightness on this display.", ok: false }
        level = parsed.name === 'brightness up' ? now + 10 : now - 10
      }
      const clamped = Math.max(0, Math.min(100, Math.round(level ?? 0)))
      try {
        await host.native.setBrightness(clamped)
      } catch (error) {
        return { text: "Couldn't set brightness: " + (error instanceof Error ? error.message : 'unknown error'), ok: false }
      }
      return { text: 'Brightness set to ' + clamped + '.', ok: true }
    }
    case 'type': {
      if (!parsed.arg) return { text: 'Use type <text>.', ok: false }
      await host.native.typeText(parsed.arg)
      return { text: 'Typed ' + parsed.arg.length + ' character(s).', ok: true }
    }
    case 'press': {
      if (!parsed.arg) return { text: 'Use press <combo>, for example press ctrl+c.', ok: false }
      await host.native.pressCombo(parsed.arg)
      return { text: 'Pressed ' + parsed.arg + '.', ok: true }
    }
    case 'paste':
      await host.native.pressCombo('ctrl+v')
      return { text: 'Pasted.', ok: true }
    case 'click':
      await host.native.click('left')
      return { text: 'Clicked left.', ok: true }
    case 'right click':
      await host.native.click('right')
      return { text: 'Clicked right.', ok: true }
    case 'scroll up':
      await host.native.scroll(-3)
      return { text: 'Scrolled up.', ok: true }
    case 'scroll down':
      await host.native.scroll(3)
      return { text: 'Scrolled down.', ok: true }
    case 'clipboard':
    case 'get clipboard': {
      const text = host.clipboardCurrent()
      return { text: text || 'Clipboard is empty.' }
    }
    case 'copy': {
      if (!parsed.arg) return { text: 'Use copy <text>.', ok: false }
      host.clipboardPush(parsed.arg)
      const now = host.clipboardCurrent()
      if (now !== parsed.arg) {
        return { text: "Couldn't verify the PC clipboard was updated.", ok: false }
      }
      return { text: 'Copied to the PC clipboard.', ok: true }
    }
    case 'files': {
      const folder = (parsed.arg || 'downloads').toLowerCase()
      if (!isBrowseFolder(folder)) {
        return { text: 'Use files downloads, files desktop, or files documents.', ok: false }
      }
      const files = await listRecentFiles(host.folders, folder as BrowseFolder)
      return { text: formatFiles(files), files }
    }
    case 'find':
    case 'find file':
    case 'search files': {
      if (!parsed.arg) return { text: 'Use find <file name>.', ok: false }
      const roots = [host.folders.desktop, host.folders.downloads, host.folders.documents]
      const found: string[] = []
      for (const root of roots) {
        await walkFiles(root, 4, found)
      }
      const needle = parsed.arg.toLowerCase()
      const matches = found.filter((path) => path.toLowerCase().includes(needle)).slice(0, 10)
      if (matches.length === 0) {
        return { text: 'No files matched "' + parsed.arg + '" in Desktop, Downloads, or Documents.', ok: false }
      }
      return { text: matches.join('\n'), ok: true }
    }
    case 'install': {
      if (!parsed.arg) return { text: 'Use install <app>.', ok: false }
      if (host.platform !== 'win32') return { text: 'install uses winget and is only available on Windows.', ok: false }
      const query = parsed.arg.replace(/'/g, "''")
      const search = await exec("winget search --name '" + query + "' --accept-source-agreements")
      const searchText = (search.stdout + '\n' + search.stderr).trim()
      if (search.code !== 0 && !search.stdout.trim()) {
        return { text: "winget search failed: " + firstLine(search), ok: false }
      }
      if (/No package found|No installed package found/i.test(searchText) && !/\w+\.\w+/.test(search.stdout)) {
        return { text: 'winget could not find "' + parsed.arg + '".', ok: false }
      }
      const install = await exec(
        "winget install --name '" + query + "' --accept-package-agreements --accept-source-agreements --silent"
      )
      const text = (install.stdout + '\n' + install.stderr).trim()
      if (/already installed/i.test(text)) {
        return { text: parsed.arg + ' is already installed.', ok: true }
      }
      if (install.code !== 0 || /No package found|No applicable installer/i.test(text)) {
        return { text: 'Install failed for "' + parsed.arg + '": ' + (text.split(/\r?\n/).filter(Boolean).slice(-2).join(' ') || 'winget error'), ok: false }
      }
      if (/Successfully installed/i.test(text)) {
        return { text: 'Installed ' + parsed.arg + '.', ok: true }
      }
      return { text: text || 'winget finished without confirming the install.', ok: /success/i.test(text) }
    }
    case 'wifi': {
      if (host.platform !== 'win32') return { text: 'Wi-Fi details are available on Windows.', ok: false }
      const result = await exec('netsh wlan show interfaces')
      if (result.code !== 0) return { text: "Couldn't read Wi-Fi: " + firstLine(result), ok: false }
      const ssid = result.stdout.match(/^\s*SSID\s*:\s*(.+)$/m)?.[1]?.trim()
      const signal = result.stdout.match(/^\s*Signal\s*:\s*(.+)$/m)?.[1]?.trim()
      const state = result.stdout.match(/^\s*State\s*:\s*(.+)$/m)?.[1]?.trim()
      if (!ssid) return { text: 'No Wi-Fi network is connected.' + (state ? ' State: ' + state + '.' : ''), ok: false }
      return { text: 'Wi-Fi: ' + ssid + (signal ? '\nSignal: ' + signal : '') + (state ? '\nState: ' + state : ''), ok: true }
    }
    case 'disk':
    case 'storage': {
      if (host.platform !== 'win32') {
        const result = await exec('df -h /')
        return { text: (result.stdout || result.stderr).trim(), ok: result.code === 0 }
      }
      const result = await exec("Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{n='FreeGB';e={[math]::Round($_.Free/1GB,1)}}, @{n='UsedGB';e={[math]::Round($_.Used/1GB,1)}} | Format-Table -AutoSize")
      if (result.code !== 0) return { text: "Couldn't read disk space: " + firstLine(result), ok: false }
      return { text: result.stdout.trim() || 'No drives found.', ok: true }
    }
    case 'uptime': {
      const seconds = Math.round(os.uptime())
      const hours = Math.floor(seconds / 3600)
      const minutes = Math.floor((seconds % 3600) / 60)
      return { text: 'Uptime: ' + hours + 'h ' + minutes + 'm', ok: true }
    }
    case 'empty recycle bin': {
      if (host.platform !== 'win32') return { text: 'Empty recycle bin is only available on Windows.', ok: false }
      const result = await exec('Clear-RecycleBin -Force -ErrorAction Stop')
      if (result.code !== 0) return { text: "Couldn't empty the Recycle Bin: " + firstLine(result), ok: false }
      return { text: 'Emptied the Recycle Bin.', ok: true }
    }
    case 'shutdown': {
      const minutes = parsed.arg ? Number(parsed.arg) : 0
      if (!Number.isFinite(minutes) || minutes < 0) {
        return { text: 'Use shutdown or shutdown <minutes>.', ok: false }
      }
      if (host.platform === 'win32') {
        const seconds = Math.round(minutes * 60)
        const result = await exec('shutdown /s /t ' + seconds)
        if (result.code !== 0) return { text: "Couldn't schedule shutdown: " + firstLine(result), ok: false }
        return { text: 'Shutdown scheduled in ' + minutes + ' minute(s).', ok: true }
      }
      return { text: 'Shutdown is only scheduled on Windows. Requested delay: ' + minutes + ' minute(s).', ok: false }
    }
    case 'cancel shutdown': {
      if (host.platform === 'win32') {
        const result = await exec('shutdown /a')
        if (result.code !== 0) return { text: "Couldn't cancel shutdown: " + firstLine(result), ok: false }
        return { text: 'Shutdown cancelled.', ok: true }
      }
      return { text: 'No Windows shutdown to cancel.', ok: false }
    }
    case 'shell':
    case 'run':
    case 'powershell': {
      if (!parsed.arg) {
        return { text: 'Add a command, for example: shell Get-Date', ok: false }
      }
      const result = await exec(parsed.arg)
      const output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n')
      if (result.code !== 0) {
        return { text: 'Command failed (exit ' + result.code + ')' + (output ? ':\n' + output : '.'), ok: false }
      }
      return { text: output || 'Command finished (exit 0).', ok: true }
    }
    case 'google':
    case 'search': {
      if (!parsed.arg) return { text: 'Use google <query> or search <query>.', ok: false }
      const url = 'https://www.google.com/search?q=' + encodeURIComponent(parsed.arg)
      return openTarget(host, exec, url)
    }
    case 'youtube':
    case 'open youtube and search': {
      const url = parsed.arg
        ? 'https://www.youtube.com/results?search_query=' + encodeURIComponent(parsed.arg)
        : 'https://www.youtube.com'
      return openTarget(host, exec, url)
    }
    case 'inspect ui': {
      const inspected = await host.native.inspectUi()
      return { text: formatUiSummary(inspected), ok: inspected.ok }
    }
    case 'click ui': {
      if (!parsed.arg) {
        return { text: 'Specify an element to click, for example: click ui Sign In', ok: false }
      }
      const res = await host.native.clickUi(parsed.arg)
      return { text: res.message, ok: res.ok }
    }
    case 'type ui': {
      const sep = parsed.arg.indexOf('|')
      if (sep <= 0) {
        return { text: 'Use: type ui <field name> | <text>', ok: false }
      }
      const field = parsed.arg.slice(0, sep).trim()
      const value = parsed.arg.slice(sep + 1).trim()
      const res = await host.native.typeUi(field, value)
      return { text: res.message, ok: res.ok }
    }
    case 'click at':
    case 'double click at':
    case 'right click at': {
      const nums = parsed.arg.match(/\d+/g)
      if (!nums || nums.length < 2) {
        return { text: 'Use coordinates, for example: click at 640 360', ok: false }
      }
      const x = Number(nums[0])
      const y = Number(nums[1])
      const mode = parsed.name === 'double click at' ? 'double' : parsed.name === 'right click at' ? 'right' : 'left'
      const res = await host.native.clickAt(x, y, mode)
      return { text: res.message, ok: res.ok }
    }
    case 'wait': {
      const rawMs = Number(parsed.arg.replace(/[^0-9.]/g, ''))
      const ms = Number.isFinite(rawMs) && rawMs > 0 ? Math.min(5000, Math.max(100, Math.round(rawMs <= 10 ? rawMs * 1000 : rawMs))) : 1000
      await new Promise((resolve) => setTimeout(resolve, ms))
      return { text: 'Waited ' + ms + ' ms.', ok: true }
    }
    case 'open': {
      if (!parsed.arg) {
        return { text: 'Use open <url or app>, for example open chrome or open https://youtube.com', ok: false }
      }
      return openTarget(host, exec, parsed.arg)
    }
    default:
      return null
  }
}

export const UNRECOGNIZED_HELP =
  'I can run built-in commands such as open chrome, google cats, youtube lofi, screenshot, windows, focus chrome, volume 40, type hello, press ctrl+c, clipboard, files downloads, find report, install vlc, wifi, disk, status, lock, and ip. For anything else, prefix it with shell, or add a free API key / Ollama in Settings.'
