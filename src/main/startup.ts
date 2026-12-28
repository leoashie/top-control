import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const RUN_KEY = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const VALUE_NAME = 'TopControl'

export function resolveStartupCommand(
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath
): string {
  const target = (env.PORTABLE_EXECUTABLE_FILE || execPath || '').trim()
  return target ? '"' + target + '"' : ''
}

export async function setWindowsStartup(
  enabled: boolean,
  platform: NodeJS.Platform = process.platform,
  execPath: string = process.execPath
): Promise<{ ok: boolean; error?: string }> {
  if (platform !== 'win32') {
    return { ok: true }
  }
  const cmd = resolveStartupCommand(process.env, execPath)
  const escapedCmd = cmd.replace(/'/g, "''")
  const psScript = enabled
    ? "New-Item -Path '" + RUN_KEY + "' -Force | Out-Null; Set-ItemProperty -Path '" + RUN_KEY + "' -Name '" + VALUE_NAME + "' -Value '" + escapedCmd + "'"
    : "Remove-ItemProperty -Path '" + RUN_KEY + "' -Name '" + VALUE_NAME + "' -ErrorAction SilentlyContinue"
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      timeout: 10000,
      windowsHide: true
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function getWindowsStartup(platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (platform !== 'win32') {
    return false
  }
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "(Get-ItemProperty -Path '" + RUN_KEY + "' -Name '" + VALUE_NAME + "' -ErrorAction SilentlyContinue).'" + VALUE_NAME + "'"
      ],
      { timeout: 8000, windowsHide: true }
    )
    return String(stdout).trim().length > 0
  } catch {
    return false
  }
}
