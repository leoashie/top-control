import { afterEach, describe, expect, it } from 'vitest'
import { startTestApp, type TestApp } from './helpers'

describe('PWA manifest and box logo routes', () => {
  let app: TestApp | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it('serves the Top Control manifest and box logo assets', async () => {
    app = await startTestApp()

    const manifest = await fetch(`${app.baseUrl}/manifest.json`)
    expect(manifest.status).toBe(200)
    expect(manifest.headers.get('content-type')).toContain('application/json')
    const body = (await manifest.json()) as {
      name: string
      short_name: string
      display: string
      theme_color: string
      background_color: string
      icons: { src: string; sizes: string }[]
    }
    expect(body.name).toBe('Top Control')
    expect(body.short_name).toBe('Top Control')
    expect(body.display).toBe('standalone')
    expect(body.theme_color).toBe('#070709')
    expect(body.background_color).toBe('#070709')
    expect(body.icons.some((icon) => icon.sizes === '192x192')).toBe(true)
    expect(body.icons.some((icon) => icon.sizes === '512x512')).toBe(true)

    for (const path of ['/favicon.ico', '/favicon.png', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/logo.png']) {
      const res = await fetch(`${app.baseUrl}${path}`)
      expect(res.status).toBe(200)
      const bytes = Buffer.from(await res.arrayBuffer())
      expect(bytes.length).toBeGreaterThan(50)
    }

    const page = await fetch(`${app.baseUrl}/`)
    const html = await page.text()
    expect(html).toContain('apple-mobile-web-app-capable')
    expect(html).toContain('manifest.json')
    expect(html).toContain('apple-touch-icon.png')
  })
})
