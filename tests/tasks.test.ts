import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MockNativeController } from '../src/main/native/mock'
import { FileShelf } from '../src/main/server/shelf'
import { parseBuiltinCommand, runBuiltinCommand, UNRECOGNIZED_HELP, type TaskHost } from '../src/main/tasks/runner'
import { AiSettingsStore } from '../src/main/tasks/settings'
import { TaskService } from '../src/main/tasks/service'
import { pair, startTestApp, type TestApp } from './helpers'

async function makeHost(): Promise<{ host: TaskHost; native: MockNativeController; shelf: FileShelf }> {
  const native = new MockNativeController()
  const shelf = new FileShelf(await mkdtemp(join(tmpdir(), 'task-shelf-')))
  await shelf.init()
  const folders = {
    downloads: await mkdtemp(join(tmpdir(), 'task-downloads-')),
    desktop: await mkdtemp(join(tmpdir(), 'task-desktop-')),
    documents: await mkdtemp(join(tmpdir(), 'task-documents-'))
  }
  let clip = ''
  const host: TaskHost = {
    platform: 'linux',
    native,
    shelf,
    captureScreenshot: () => native.screenshot(),
    tunnelUrl: () => null,
    clipboardCurrent: () => clip,
    clipboardPush: (text) => {
      clip = text
    },
    folders,
    exec: async (command) => ({ stdout: `ran:${command}`, stderr: '', code: 0 })
  }
  return { host, native, shelf }
}

describe('built-in task runner', () => {
  it('parses smart commands and leaves free text unmatched', () => {
    expect(parseBuiltinCommand('open chrome')).toEqual({ name: 'open', arg: 'chrome' })
    expect(parseBuiltinCommand('shell Get-Date')).toEqual({ name: 'shell', arg: 'Get-Date' })
    expect(parseBuiltinCommand('run echo hi')).toEqual({ name: 'run', arg: 'echo hi' })
    expect(parseBuiltinCommand('cancel shutdown')).toEqual({ name: 'cancel shutdown', arg: '' })
    expect(parseBuiltinCommand('please open chrome')).toEqual({ name: 'open', arg: 'chrome' })
    expect(parseBuiltinCommand('google cute cats')).toEqual({ name: 'google', arg: 'cute cats' })
    expect(parseBuiltinCommand('youtube lofi beats')).toEqual({ name: 'youtube', arg: 'lofi beats' })
    expect(parseBuiltinCommand('open youtube and search lofi')).toEqual({
      name: 'open youtube and search',
      arg: 'lofi'
    })
    expect(parseBuiltinCommand('volume 40')).toEqual({ name: 'volume', arg: '40' })
    expect(parseBuiltinCommand('volume up')).toEqual({ name: 'volume up', arg: '' })
    expect(parseBuiltinCommand('press ctrl+c')).toEqual({ name: 'press', arg: 'ctrl+c' })
    expect(parseBuiltinCommand('files downloads')).toEqual({ name: 'files', arg: 'downloads' })
    expect(parseBuiltinCommand('focus chrome')).toEqual({ name: 'focus', arg: 'chrome' })
    expect(parseBuiltinCommand('minimize all')).toEqual({ name: 'minimize all', arg: '' })
  })

  it('runs lock, shell, screenshot, and open without an API key', async () => {
    const { host, native, shelf } = await makeHost()

    const locked = await runBuiltinCommand('lock', host)
    expect(locked?.text).toContain('Lock')
    expect(native.getEvents().some((event) => event.kind === 'power')).toBe(true)

    const shelled = await runBuiltinCommand('shell echo hello', host)
    expect(shelled?.text).toBe('ran:echo hello')

    const shot = await runBuiltinCommand('screenshot', host)
    expect(shot?.imageId).toBeTruthy()
    expect(shelf.list()[0]?.mime).toBe('image/png')

    const opened = await runBuiltinCommand('open youtube', host)
    expect(opened?.text.toLowerCase()).toContain('youtube')
  })

  it('handles search, windows, clipboard, volume, and files without an API key', async () => {
    const { host, native } = await makeHost()
    await writeFile(join(host.folders.downloads, 'notes.txt'), 'hello')

    const searched = await runBuiltinCommand('google top control', host)
    expect(searched?.text).toContain('google.com/search')

    const windows = await runBuiltinCommand('windows', host)
    expect(windows?.windows?.length).toBeGreaterThan(0)
    expect(windows?.windows?.[0]?.pid).toBeGreaterThan(0)

    const focused = await runBuiltinCommand('focus chrome', host)
    expect(focused?.text.toLowerCase()).toContain('focus')

    await runBuiltinCommand('copy hello from phone', host)
    const clip = await runBuiltinCommand('clipboard', host)
    expect(clip?.text).toBe('hello from phone')

    await runBuiltinCommand('volume 35', host)
    expect(native.volume).toBe(35)

    const files = await runBuiltinCommand('files downloads', host)
    expect(files?.files?.some((item) => item.name === 'notes.txt')).toBe(true)
  })

  it('explains unrecognized free text when no AI key is configured', async () => {
    const { host } = await makeHost()
    const settings = new AiSettingsStore(join(await mkdtemp(join(tmpdir(), 'task-ai-')), 'ai.json'))
    await settings.init()
    const service = new TaskService(host, settings, () => undefined)
    const events = await service.run('summarize my desktop')
    expect(events.at(-1)?.text).toBe(UNRECOGNIZED_HELP)
  })
})

describe('screenshot and task HTTP endpoints', () => {
  let app: TestApp | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it('captures a screenshot for a paired phone and serves the PNG', async () => {
    app = await startTestApp()
    const denied = await fetch(`${app.baseUrl}/api/screenshot`, { method: 'POST' })
    expect(denied.status).toBe(401)

    const state = await app.runtime.getState()
    const session = await pair(app.baseUrl, state.pin)
    const created = await fetch(`${app.baseUrl}/api/screenshot`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session}` }
    })
    expect(created.status).toBe(200)
    const body = (await created.json()) as { id: string; url: string }
    expect(body.url).toBe(`/api/screenshot/${body.id}`)

    const image = await fetch(`${app.baseUrl}${body.url}`, {
      headers: { authorization: `Bearer ${session}` }
    })
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
    const bytes = Buffer.from(await image.arrayBuffer())
    expect(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true)
  })

  it('runs a built-in task over HTTP and streams a screenshot into the task log', async () => {
    app = await startTestApp()
    const state = await app.runtime.getState()
    const session = await pair(app.baseUrl, state.pin)

    const locked = await fetch(`${app.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'lock' })
    })
    expect(locked.status).toBe(200)
    expect(app.native.getEvents().some((event) => event.kind === 'power')).toBe(true)

    const shot = await fetch(`${app.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'screenshot' })
    })
    const payload = (await shot.json()) as { events: { imageUrl?: string; text: string }[] }
    const imageEvent = payload.events.find((event) => event.imageUrl)
    expect(imageEvent?.imageUrl).toMatch(/^\/api\/screenshot\//)
  })

  it('returns structured windows for the phone switcher', async () => {
    app = await startTestApp()
    const state = await app.runtime.getState()
    const session = await pair(app.baseUrl, state.pin)
    const listed = await fetch(`${app.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'windows' })
    })
    expect(listed.status).toBe(200)
    const payload = (await listed.json()) as {
      events: { windows?: { title: string; process: string; pid: number }[] }[]
    }
    const windows = payload.events.find((event) => event.windows)?.windows ?? []
    expect(windows.length).toBeGreaterThan(0)
    expect(windows[0]?.title).toBeTruthy()
    expect(windows[0]?.process).toBeTruthy()
    expect(windows[0]?.pid).toBeGreaterThan(0)

    const focused = await fetch(`${app.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'focus chrome' })
    })
    expect(focused.status).toBe(200)
    expect(app.native.getEvents().some((event) => event.kind === 'windows.focus')).toBe(true)
  })
})
