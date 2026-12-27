import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryClipboard } from '../src/main/clipboard/history'
import { MockNativeController } from '../src/main/native/mock'
import { createRuntime, type NotchRuntime } from '../src/main/runtime'

export interface TestApp {
  runtime: NotchRuntime
  native: MockNativeController
  clipboard: MemoryClipboard
  folders: { downloads: string; desktop: string; documents: string }
  baseUrl: string
  close: () => Promise<void>
}

export async function startTestApp(): Promise<TestApp> {
  const phoneRoot = await mkdtemp(join(tmpdir(), 'notch-phone-'))
  await cp(join(process.cwd(), 'src/phone/public'), phoneRoot, { recursive: true })
  await writeFile(join(phoneRoot, 'index.html'), await readFile(join(process.cwd(), 'src/phone/index.html'), 'utf8'))
  const shelfDir = await mkdtemp(join(tmpdir(), 'notch-shelf-'))
  const userDataDir = await mkdtemp(join(tmpdir(), 'notch-data-'))
  const folders = {
    downloads: await mkdtemp(join(tmpdir(), 'notch-downloads-')),
    desktop: await mkdtemp(join(tmpdir(), 'notch-desktop-')),
    documents: await mkdtemp(join(tmpdir(), 'notch-documents-'))
  }
  await mkdir(folders.downloads, { recursive: true })
  const native = new MockNativeController()
  const clipboard = new MemoryClipboard()
  const runtime = await createRuntime({
    port: 0,
    host: '127.0.0.1',
    phoneRoot,
    shelfDir,
    userDataDir,
    native,
    clipboard,
    platform: 'linux',
    folders
  })
  return {
    runtime,
    native,
    clipboard,
    folders,
    baseUrl: `http://127.0.0.1:${runtime.port}`,
    close: () => runtime.close()
  }
}

export async function pair(baseUrl: string, pin: string, deviceName = 'Test Phone'): Promise<string> {
  const res = await fetch(`${baseUrl}/api/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pin, deviceName })
  })
  const body = (await res.json()) as { session?: string; error?: string }
  if (!res.ok || !body.session) {
    throw new Error(body.error ?? `pair failed: ${res.status}`)
  }
  return body.session
}

export function waitForMessage(socket: WebSocket, predicate: (data: unknown) => boolean, timeoutMs = 4000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for websocket message')), timeoutMs)
    const onMessage = (event: MessageEvent) => {
      const data = JSON.parse(String(event.data)) as unknown
      if (predicate(data)) {
        clearTimeout(timer)
        socket.removeEventListener('message', onMessage)
        resolve(data)
      }
    }
    socket.addEventListener('message', onMessage)
  })
}
