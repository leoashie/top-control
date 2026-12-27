import { afterEach, describe, expect, it } from 'vitest'
import { pair, startTestApp, type TestApp } from './helpers'

describe('pairing token auth', () => {
  let app: TestApp | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it('rejects an invalid PIN and accepts the live PIN', async () => {
    app = await startTestApp()
    const state = await app.runtime.getState()

    const wrongPin = state.pin === '0000' ? '1111' : '0000'
    const denied = await fetch(`${app.baseUrl}/api/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin: wrongPin, deviceName: 'Intruder' })
    })
    expect(denied.status).toBe(401)

    const session = await pair(app.baseUrl, state.pin)
    const ok = await fetch(`${app.baseUrl}/api/session`, {
      headers: { authorization: `Bearer ${session}` }
    })
    expect(ok.status).toBe(200)
    const body = (await ok.json()) as { device: { name: string } }
    expect(body.device.name).toBe('Test Phone')
  })

  it('rate-limits repeated failed PIN attempts', async () => {
    app = await startTestApp()
    const state = await app.runtime.getState()
    const wrongPin = state.pin === '0000' ? '1111' : '0000'

    for (let i = 0; i < 8; i += 1) {
      const denied = await fetch(`${app.baseUrl}/api/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin: wrongPin, deviceName: 'Intruder' })
      })
      expect(denied.status).toBe(401)
    }

    const locked = await fetch(`${app.baseUrl}/api/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin: state.pin, deviceName: 'Phone' })
    })
    expect(locked.status).toBe(401)
    const body = (await locked.json()) as { error: string }
    expect(body.error.toLowerCase()).toContain('too many attempts')
  })

  it('blocks shelf access without a session and after disconnect', async () => {
    app = await startTestApp()
    const unauth = await fetch(`${app.baseUrl}/api/shelf`)
    expect(unauth.status).toBe(401)

    const state = await app.runtime.getState()
    const session = await pair(app.baseUrl, state.pin)
    const allowed = await fetch(`${app.baseUrl}/api/shelf`, {
      headers: { authorization: `Bearer ${session}` }
    })
    expect(allowed.status).toBe(200)

    await app.runtime.disconnect()
    const after = await fetch(`${app.baseUrl}/api/shelf`, {
      headers: { authorization: `Bearer ${session}` }
    })
    expect(after.status).toBe(401)
  })
})
