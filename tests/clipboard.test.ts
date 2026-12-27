import { afterEach, describe, expect, it } from 'vitest'
import { pair, startTestApp, waitForMessage, type TestApp } from './helpers'

describe('clipboard history sync', () => {
  let app: TestApp | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it('tracks PC copies and syncs push/pull with the phone', async () => {
    app = await startTestApp()
    app.clipboard.writeText('https://example.com/notes')
    app.runtime.clipboard.captureFromSystem()
    expect(app.runtime.clipboard.list()[0]?.text).toBe('https://example.com/notes')

    const denied = await fetch(`${app.baseUrl}/api/clipboard`)
    expect(denied.status).toBe(401)

    const state = await app.runtime.getState()
    const session = await pair(app.baseUrl, state.pin)

    const pulled = await fetch(`${app.baseUrl}/api/clipboard`, {
      headers: { authorization: `Bearer ${session}` }
    })
    const pulledBody = (await pulled.json()) as { text: string; history: { text: string }[] }
    expect(pulledBody.text).toBe('https://example.com/notes')
    expect(pulledBody.history[0]?.text).toBe('https://example.com/notes')

    const pushed = await fetch(`${app.baseUrl}/api/clipboard`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ text: 'from phone' })
    })
    expect(pushed.status).toBe(200)
    expect(app.clipboard.readText()).toBe('from phone')

    const socket = new WebSocket(`ws://127.0.0.1:${app.runtime.port}/ws?session=${session}`)
    await waitForMessage(socket, (data) => (data as { type: string }).type === 'clipboard')
    socket.send(JSON.stringify({ type: 'clipboard.push', text: 'via websocket' }))
    const synced = (await waitForMessage(
      socket,
      (data) => (data as { type: string; text?: string }).type === 'clipboard' && (data as { text: string }).text === 'via websocket'
    )) as { text: string }
    expect(synced.text).toBe('via websocket')
    expect(app.runtime.clipboard.list().some((entry) => entry.text === 'via websocket')).toBe(true)
    socket.close()
  })
})
