import { afterEach, describe, expect, it } from 'vitest'
import { sanitizeFilename } from '../src/main/server/shelf'
import { pair, startTestApp, type TestApp } from './helpers'

describe('file shelf endpoints', () => {
  let app: TestApp | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it('sanitizes names and blocks path traversal', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd')
    expect(sanitizeFilename('..\\..\\windows\\notepad.exe')).toBe('notepad.exe')
    expect(sanitizeFilename('..')).toBe('upload.bin')
  })

  it('uploads, lists, and downloads a file for a paired phone', async () => {
    app = await startTestApp()
    const state = await app.runtime.getState()
    const session = await pair(app.baseUrl, state.pin)

    const form = new FormData()
    form.append('file', new Blob(['hello shelf'], { type: 'text/plain' }), '../../secret notes.txt')

    const uploaded = await fetch(`${app.baseUrl}/api/shelf/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session}` },
      body: form
    })
    expect(uploaded.status).toBe(200)
    const body = (await uploaded.json()) as { items: { id: string; name: string; source: string }[] }
    expect(body.items[0]?.name).toBe('secret notes.txt')
    expect(body.items[0]?.source).toBe('phone')

    const listed = await fetch(`${app.baseUrl}/api/shelf`, {
      headers: { authorization: `Bearer ${session}` }
    })
    const listBody = (await listed.json()) as { items: { id: string }[] }
    expect(listBody.items).toHaveLength(1)

    const download = await fetch(`${app.baseUrl}/api/shelf/${body.items[0]?.id}`, {
      headers: { authorization: `Bearer ${session}` }
    })
    expect(download.status).toBe(200)
    expect(await download.text()).toBe('hello shelf')
  })

  it('rejects oversized uploads', async () => {
    app = await startTestApp()
    const state = await app.runtime.getState()
    const session = await pair(app.baseUrl, state.pin)
    const huge = new Uint8Array(50 * 1024 * 1024 + 10)
    const form = new FormData()
    form.append('file', new Blob([huge]), 'huge.bin')
    const uploaded = await fetch(`${app.baseUrl}/api/shelf/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session}` },
      body: form
    })
    expect(uploaded.status).toBe(413)
  })
})
