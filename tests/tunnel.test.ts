import { describe, expect, it } from 'vitest'
import { cloudflaredDownloadUrl, parseTunnelUrl } from '../src/main/tunnel'

describe('cloudflare tunnel URL parsing', () => {
  it('extracts a trycloudflare HTTPS URL from cloudflared logs', () => {
    const log = `
2026-12-26T15:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...
2026-12-26T15:00:02Z INF |  https://calm-forest-12.trycloudflare.com                                   |
`
    expect(parseTunnelUrl(log)).toBe('https://calm-forest-12.trycloudflare.com')
  })

  it('strips a trailing slash and ignores unrelated https links', () => {
    expect(parseTunnelUrl('see https://example.com and https://alpha-beta.trycloudflare.com/')).toBe(
      'https://alpha-beta.trycloudflare.com'
    )
    expect(parseTunnelUrl('no tunnel yet')).toBeNull()
  })

  it('points Windows downloads at the official amd64 release asset', () => {
    expect(cloudflaredDownloadUrl('win32')).toBe(
      'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
    )
  })
})
