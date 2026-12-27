import { afterEach, describe, expect, it } from 'vitest'
import { pair, startTestApp, waitForMessage, type TestApp } from './helpers'

describe('websocket command dispatch', () => {
  let app: TestApp | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it('rejects commands before auth and dispatches mouse, media, and keys after pairing', async () => {
    app = await startTestApp()
    const socket = new WebSocket(`ws://127.0.0.1:${app.runtime.port}/ws`)
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve())
      socket.addEventListener('error', () => reject(new Error('ws open failed')))
    })

    socket.send(JSON.stringify({ type: 'mouse.click', button: 'left' }))
    const denied = (await waitForMessage(socket, (data) => (data as { type: string }).type === 'auth.error')) as {
      type: string
    }
    expect(denied.type).toBe('auth.error')

    const state = await app.runtime.getState()
    const session = await pair(app.baseUrl, state.pin)
    socket.send(JSON.stringify({ type: 'auth', session }))
    await waitForMessage(socket, (data) => (data as { type: string }).type === 'auth.ok')

    socket.send(JSON.stringify({ type: 'mouse.move', dx: 12, dy: -4 }))
    socket.send(JSON.stringify({ type: 'mouse.click', button: 'right' }))
    socket.send(JSON.stringify({ type: 'mouse.scroll', dy: 20 }))
    socket.send(JSON.stringify({ type: 'key.type', text: 'hello' }))
    socket.send(JSON.stringify({ type: 'key.tap', key: 'enter' }))
    socket.send(JSON.stringify({ type: 'media', action: 'playpause' }))
    socket.send(JSON.stringify({ type: 'power', action: 'lock' }))
    socket.send(JSON.stringify({ type: 'key.tap', key: 'altTab' }))
    socket.send(JSON.stringify({ type: 'key.combo', combo: 'ctrl+c' }))
    socket.send(JSON.stringify({ type: 'ping' }))
    await waitForMessage(socket, (data) => (data as { type: string }).type === 'pong')

    await new Promise((resolve) => setTimeout(resolve, 50))
    const kinds = app.native.getEvents().map((event) => event.kind)
    expect(kinds).toContain('mouse.move')
    expect(kinds).toContain('mouse.click')
    expect(kinds).toContain('mouse.scroll')
    expect(kinds).toContain('key.type')
    expect(kinds).toContain('key.tap')
    expect(kinds).toContain('key.combo')
    expect(kinds).toContain('media')
    expect(kinds).toContain('power')
    expect(app.native.typed).toBe('hello')
    expect(app.native.cursor).toEqual({ x: 12, y: -4 })

    socket.close()
  })
})
