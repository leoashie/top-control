import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_UPLOAD_BYTES } from '../src/shared/protocol'
import { resolveBrowseFile, saveDownload } from '../src/main/files/browse'
import { pair, startTestApp, type TestApp } from './helpers'

describe('phone file transfer and browse', () => {
  let app: TestApp | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it('keeps browse paths inside the chosen folder', () => {
    const folders = { downloads: '/tmp/dl', desktop: '/tmp/desk', documents: '/tmp/docs' }
    expect(resolveBrowseFile(folders, 'downloads', '../../etc/passwd')).toBe('/tmp/dl/passwd')
    expect(resolveBrowseFile(folders, 'downloads', '..')).toBe('/tmp/dl/upload.bin')
  })

  it('rejects oversized downloads', async () => {
    const folders = {
      downloads: '/tmp/topcontrol-size-test',
      desktop: '/tmp/topcontrol-size-test',
      documents: '/tmp/topcontrol-size-test'
    }
    await expect(saveDownload(folders, 'huge.bin', Buffer.alloc(MAX_UPLOAD_BYTES + 1))).rejects.toMatchObject({
      status: 413
    })
  })

  it('requires a session, sanitizes uploads, lists, downloads, and opens files', async () => {
    app = await startTestApp()
    const denied = await fetch(`${app.baseUrl}/api/files?folder=downloads`)
    expect(denied.status).toBe(401)

    const state = await app.runtime.getState()
    const session = await pair(app.baseUrl, state.pin)
    await writeFile(join(app.folders.desktop, 'desk.txt'), 'desktop file')

    const form = new FormData()
    form.append('file', new Blob(['from phone'], { type: 'text/plain' }), '../../phone notes.txt')
    const uploaded = await fetch(`${app.baseUrl}/api/files/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session}` },
      body: form
    })
    expect(uploaded.status).toBe(200)
    const uploadedBody = (await uploaded.json()) as { file: { name: string; folder: string } }
    expect(uploadedBody.file.name).toBe('phone notes.txt')
    expect(uploadedBody.file.folder).toBe('downloads')

    const listed = await fetch(`${app.baseUrl}/api/files?folder=downloads`, {
      headers: { authorization: `Bearer ${session}` }
    })
    const listBody = (await listed.json()) as { files: { name: string }[] }
    expect(listBody.files.some((item) => item.name === 'phone notes.txt')).toBe(true)

    const downloaded = await fetch(
      `${app.baseUrl}/api/files/download?folder=downloads&name=${encodeURIComponent('phone notes.txt')}`,
      { headers: { authorization: `Bearer ${session}` } }
    )
    expect(downloaded.status).toBe(200)
    expect(await downloaded.text()).toBe('from phone')

    const traversal = await fetch(`${app.baseUrl}/api/files/download?folder=downloads&name=${encodeURIComponent('../desk.txt')}`, {
      headers: { authorization: `Bearer ${session}` }
    })
    expect(traversal.status).toBe(404)

    const opened = await fetch(`${app.baseUrl}/api/files/open`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' },
      body: JSON.stringify({ folder: 'desktop', name: 'desk.txt' })
    })
    expect(opened.status).toBe(200)
  })
})
