import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, access, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import type { InternetStatus } from '../shared/protocol'

const execFileAsync = promisify(execFile)

const TUNNEL_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i

export function parseTunnelUrl(output: string): string | null {
  const match = output.match(TUNNEL_URL_RE)
  return match ? match[0].replace(/\/$/, '') : null
}

export function cloudflaredDownloadUrl(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    return 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
  }
  if (platform === 'darwin') {
    return 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz'
  }
  return 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64'
}

export function cloudflaredBinaryName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

export async function ensureCloudflared(binDir: string, platform: NodeJS.Platform = process.platform): Promise<string> {
  await mkdir(binDir, { recursive: true })
  const local = join(binDir, cloudflaredBinaryName(platform))
  if (await exists(local)) {
    return local
  }
  if (platform === 'darwin') {
    throw new Error('Install cloudflared to enable Internet Access on macOS.')
  }
  const response = await fetch(cloudflaredDownloadUrl(platform))
  if (!response.ok || !response.body) {
    throw new Error(`Could not download cloudflared (${response.status})`)
  }
  const temp = `${local}.download`
  try {
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(temp))
    if (platform !== 'win32') {
      await chmod(temp, 0o755)
    }
    await rename(temp, local)
  } catch (error) {
    await unlink(temp).catch(() => undefined)
    throw error
  }
  return local
}

export async function findCloudflaredOnPath(platform: NodeJS.Platform = process.platform): Promise<string | null> {
  const lookups = platform === 'win32' ? ['cloudflared.exe', 'cloudflared'] : ['cloudflared']
  const command = platform === 'win32' ? 'where' : 'which'
  for (const name of lookups) {
    try {
      const { stdout } = await execFileAsync(command, [name])
      const found = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean)
      if (found) {
        return found
      }
    } catch {
      // not on PATH
    }
  }
  return null
}

export interface TunnelSnapshot {
  enabled: boolean
  status: InternetStatus
  url: string | null
  error: string | null
}

export class QuickTunnel {
  private child: ChildProcess | null = null
  private snapshot: TunnelSnapshot = {
    enabled: false,
    status: 'off',
    url: null,
    error: null
  }

  constructor(
    private readonly binDir: string,
    private readonly onChange: () => void,
    private readonly platform: NodeJS.Platform = process.platform
  ) {}

  getState(): TunnelSnapshot {
    return { ...this.snapshot }
  }

  async start(port: number): Promise<TunnelSnapshot> {
    if (this.child && (this.snapshot.status === 'ready' || this.snapshot.status === 'starting')) {
      return this.getState()
    }
    await this.stop()
    this.snapshot = { enabled: true, status: 'starting', url: null, error: null }
    this.onChange()
    try {
      const binary = await this.resolveBinary()
      const child = spawn(binary, ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      })
      this.child = child
      const url = await this.waitForUrl(child)
      this.snapshot = { enabled: true, status: 'ready', url, error: null }
      this.onChange()
      child.on('exit', () => {
        if (this.child === child) {
          this.child = null
          if (this.snapshot.enabled) {
            this.snapshot = {
              enabled: true,
              status: 'error',
              url: null,
              error: 'Internet tunnel stopped unexpectedly.'
            }
            this.onChange()
          }
        }
      })
      return this.getState()
    } catch (error) {
      await this.stop()
      this.snapshot = {
        enabled: false,
        status: 'error',
        url: null,
        error: error instanceof Error ? error.message : 'Could not start Internet Access'
      }
      this.onChange()
      return this.getState()
    }
  }

  async stop(): Promise<TunnelSnapshot> {
    const child = this.child
    this.child = null
    if (child && !child.killed) {
      child.kill()
    }
    this.snapshot = { enabled: false, status: 'off', url: null, error: null }
    this.onChange()
    return this.getState()
  }

  private async resolveBinary(): Promise<string> {
    const local = join(this.binDir, cloudflaredBinaryName(this.platform))
    if (await exists(local)) {
      return local
    }
    const installed = await findCloudflaredOnPath(this.platform)
    if (installed) {
      return installed
    }
    return ensureCloudflared(this.binDir, this.platform)
  }

  private waitForUrl(child: ChildProcess): Promise<string> {
    return new Promise((resolve, reject) => {
      let buffer = ''
      const timer = setTimeout(() => {
        reject(new Error('Timed out waiting for the Cloudflare tunnel URL'))
      }, 25000)

      const onData = (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        const url = parseTunnelUrl(buffer)
        if (url) {
          clearTimeout(timer)
          resolve(url)
        }
      }

      child.stdout?.on('data', onData)
      child.stderr?.on('data', onData)
      child.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.once('exit', (code) => {
        if (!parseTunnelUrl(buffer)) {
          clearTimeout(timer)
          reject(new Error(`cloudflared exited before publishing a URL (${code ?? 'unknown'})`))
        }
      })
    })
  }
}
