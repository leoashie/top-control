import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { MATCH_THRESHOLD, rankCandidates, type LaunchCandidate } from './match'

export type { LaunchCandidate }

const execFileAsync = promisify(execFile)

export interface OpenOutcome {
  ok: boolean
  message: string
  target?: string
}

export interface ExecResult {
  stdout: string
  stderr: string
  code: number
}

const DISCOVERY_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$items = New-Object System.Collections.Generic.List[object]
function Add-Cand([string]$name, [string]$path, [string]$kind) {
  if ([string]::IsNullOrWhiteSpace($name) -or [string]::IsNullOrWhiteSpace($path)) { return }
  $items.Add([pscustomobject]@{ name = $name; path = $path; kind = $kind })
}
$startMenus = @(
  (Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs'),
  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs')
)
foreach ($dir in $startMenus) {
  if (Test-Path $dir) {
    Get-ChildItem -LiteralPath $dir -Recurse -File -Include *.lnk,*.url,*.appref-ms | ForEach-Object {
      Add-Cand $_.BaseName $_.FullName 'shortcut'
    }
  }
}
$desktops = @((Join-Path $env:USERPROFILE 'Desktop'), (Join-Path $env:PUBLIC 'Desktop'))
foreach ($dir in $desktops) {
  if (Test-Path $dir) {
    Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Extension -in '.lnk','.url','.exe' } | ForEach-Object {
      Add-Cand $_.BaseName $_.FullName 'desktop'
    }
  }
}
try {
  Get-StartApps | ForEach-Object { Add-Cand $_.Name $_.AppID 'store' }
} catch {}
$appPathRoots = @(
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths',
  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths'
)
foreach ($root in $appPathRoots) {
  if (Test-Path $root) {
    Get-ChildItem $root | ForEach-Object {
      $exe = (Get-ItemProperty $_.PSPath).'(default)'
      if ($exe) { Add-Cand ([IO.Path]::GetFileNameWithoutExtension($_.PSChildName)) $exe 'apppath' }
    }
  }
}
$downloads = Join-Path $env:USERPROFILE 'Downloads'
if (Test-Path $downloads) {
  Get-ChildItem -LiteralPath $downloads -File | Where-Object { $_.Extension -in '.exe','.msi','.lnk','.url' } | ForEach-Object {
    Add-Cand $_.Name $_.FullName 'downloads'
  }
}
Get-Command -CommandType Application -ErrorAction SilentlyContinue | ForEach-Object {
  Add-Cand ([IO.Path]::GetFileNameWithoutExtension($_.Name)) $_.Source 'command'
}
$items | ConvertTo-Json -Compress -Depth 3
`

function psQuote(value: string): string {
  return "'" + value.replace(/'/g, "''") + "'"
}

export async function runPowerShell(script: string, timeout = 25000): Promise<ExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }
    )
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

function parseCandidates(stdout: string): LaunchCandidate[] {
  const text = stdout.trim()
  if (!text) {
    return []
  }
  try {
    const parsed = JSON.parse(text) as LaunchCandidate | LaunchCandidate[]
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    return rows
      .filter((row) => row && row.name && row.path)
      .map((row) => ({ name: String(row.name), path: String(row.path), kind: String(row.kind ?? '') }))
  } catch {
    return []
  }
}

const KIND_PRIORITY: Record<string, number> = {
  path: 0,
  shortcut: 1,
  desktop: 2,
  store: 3,
  apppath: 4,
  command: 5,
  downloads: 6
}

export function chooseCandidate(query: string, candidates: LaunchCandidate[]): {
  best?: LaunchCandidate
  close: LaunchCandidate[]
} {
  const ranked = rankCandidates(query, candidates).filter((item) => item.score >= MATCH_THRESHOLD)
  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const pa = KIND_PRIORITY[a.candidate.kind] ?? 9
    const pb = KIND_PRIORITY[b.candidate.kind] ?? 9
    if (pa !== pb) return pa - pb
    return a.candidate.name.length - b.candidate.name.length
  })
  const close = rankCandidates(query, candidates)
    .filter((item) => item.score > 0 && item.score < MATCH_THRESHOLD)
    .slice(0, 3)
    .map((item) => item.candidate)
  return { best: ranked[0]?.candidate, close }
}

const KNOWN: Record<string, { label: string; launch: string; check?: string }> = {
  downloads: { label: 'Downloads', launch: "Start-Process explorer.exe -ArgumentList 'shell:Downloads'" },
  desktop: { label: 'Desktop', launch: "Start-Process explorer.exe -ArgumentList 'shell:Desktop'" },
  documents: { label: 'Documents', launch: "Start-Process explorer.exe -ArgumentList 'shell:Personal'" },
  pictures: { label: 'Pictures', launch: "Start-Process explorer.exe -ArgumentList 'shell:My Pictures'" },
  settings: { label: 'Settings', launch: "Start-Process 'ms-settings:'" },
  'task manager': { label: 'Task Manager', launch: 'Start-Process taskmgr.exe' },
  taskmanager: { label: 'Task Manager', launch: 'Start-Process taskmgr.exe' },
  'control panel': { label: 'Control Panel', launch: 'Start-Process control.exe' },
  calculator: { label: 'Calculator', launch: 'Start-Process calc.exe' },
  calc: { label: 'Calculator', launch: 'Start-Process calc.exe' },
  notepad: { label: 'Notepad', launch: 'Start-Process notepad.exe' },
  paint: { label: 'Paint', launch: 'Start-Process mspaint.exe' },
  cmd: { label: 'Command Prompt', launch: 'Start-Process cmd.exe' },
  'command prompt': { label: 'Command Prompt', launch: 'Start-Process cmd.exe' },
  powershell: { label: 'PowerShell', launch: 'Start-Process powershell.exe' },
  terminal: { label: 'Terminal', launch: 'Start-Process wt.exe' },
  explorer: { label: 'File Explorer', launch: 'Start-Process explorer.exe' },
  'file explorer': { label: 'File Explorer', launch: 'Start-Process explorer.exe' },
  files: { label: 'File Explorer', launch: 'Start-Process explorer.exe' },
  edge: { label: 'Microsoft Edge', launch: 'Start-Process msedge.exe' },
  'microsoft edge': { label: 'Microsoft Edge', launch: 'Start-Process msedge.exe' }
}

function normalizeKnown(query: string): string {
  return query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(the|my|a|an|official|app|application|program)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function looksLikeUrl(value: string): boolean {
  const text = value.trim()
  if (/^https?:\/\/\S+$/i.test(text)) return true
  if (/^ms-settings:\S*$/i.test(text)) return true
  return /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/:?#]\S*)?$/i.test(text)
}

async function launchWindows(script: string, exec?: (command: string) => Promise<ExecResult>): Promise<ExecResult> {
  const wrapped = "$ErrorActionPreference = 'Stop'\ntry {\n" + script + "\n  exit 0\n} catch {\n  [Console]::Error.WriteLine($_.Exception.Message)\n  exit 1\n}"
  if (exec) {
    return exec(wrapped)
  }
  return runPowerShell(wrapped)
}

function cleanError(result: ExecResult): string {
  const text = (result.stderr || result.stdout || 'unknown error').trim().split(/\r?\n/).filter(Boolean)[0] ?? 'unknown error'
  return text.slice(0, 240)
}

export async function openWindowsQuery(
  raw: string,
  exec?: (command: string) => Promise<ExecResult>,
  discover?: () => Promise<LaunchCandidate[]>
): Promise<OpenOutcome> {
  const query = raw.trim().replace(/^["']|["']$/g, '')
  if (!query) {
    return { ok: false, message: 'Use open <app, file, folder, or URL>.' }
  }

  if (looksLikeUrl(query)) {
    const url = /^https?:\/\//i.test(query) || /^ms-settings:/i.test(query) ? query : 'https://' + query
    const result = await launchWindows('Start-Process ' + psQuote(url), exec)
    if (result.code !== 0) {
      return { ok: false, message: 'Couldn\'t open ' + url + ': ' + cleanError(result) }
    }
    return { ok: true, message: 'Opened ' + url, target: url }
  }

  if (/^[a-zA-Z]:\\/.test(query) || query.startsWith('\\\\') || query.startsWith('%')) {
    const exists = existsSync(query)
    if (!exists && !query.startsWith('%')) {
      return { ok: false, message: 'Couldn\'t find "' + query + '". That path does not exist.' }
    }
    const result = await launchWindows('Start-Process -FilePath ' + psQuote(query), exec)
    if (result.code !== 0) {
      return { ok: false, message: 'Couldn\'t open "' + query + '": ' + cleanError(result) }
    }
    return { ok: true, message: 'Opened ' + query, target: query }
  }

  const knownKey = normalizeKnown(query)
  const known = KNOWN[knownKey]
  if (known) {
    const result = await launchWindows(known.launch, exec)
    if (result.code !== 0) {
      return { ok: false, message: 'Couldn\'t open ' + known.label + ': ' + cleanError(result) }
    }
    return { ok: true, message: 'Opened ' + known.label, target: known.label }
  }

  let candidates: LaunchCandidate[] = []
  if (discover) {
    candidates = await discover()
  } else if (exec) {
    const result = await exec(DISCOVERY_SCRIPT)
    if (result.code !== 0 && !result.stdout.trim()) {
      return { ok: false, message: 'Couldn\'t search installed apps: ' + cleanError(result) }
    }
    candidates = parseCandidates(result.stdout)
  } else {
    const result = await runPowerShell(DISCOVERY_SCRIPT)
    candidates = parseCandidates(result.stdout)
  }

  // PATH command exact name
  const { best, close } = chooseCandidate(query, candidates)
  if (!best) {
    const hint = close.length ? ' Close matches: ' + close.map((item) => item.name).join(', ') + '.' : ''
    return {
      ok: false,
      message: 'Couldn\'t find "' + query + '" installed on this PC or in Downloads.' + hint
    }
  }

  let launch: string
  if (best.kind === 'store') {
    launch = 'Start-Process explorer.exe -ArgumentList ' + psQuote('shell:AppsFolder\\' + best.path)
  } else {
    launch = 'if (-not (Test-Path -LiteralPath ' + psQuote(best.path) + ')) { throw "Missing " + ' + psQuote(best.path) + ' }\nStart-Process -FilePath ' + psQuote(best.path)
  }
  const launched = await launchWindows(launch, exec)
  if (launched.code !== 0) {
    return { ok: false, message: 'Found ' + best.name + ' but couldn\'t open it: ' + cleanError(launched) }
  }
  if (best.kind === 'downloads') {
    const installer = /\.(exe|msi)$/i.test(best.path)
    return {
      ok: true,
      message: installer
        ? 'Opened installer ' + best.name + ' from Downloads (' + best.path + ')'
        : 'Opened ' + best.name + ' from Downloads (' + best.path + ')',
      target: best.path
    }
  }
  return { ok: true, message: 'Opened ' + best.name + ' (' + best.path + ')', target: best.path }
}

export { DISCOVERY_SCRIPT }
