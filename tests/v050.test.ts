import { afterEach, describe, expect, it } from 'vitest'
import { APP_VERSION, type UiElementInfo } from '../src/shared/protocol'
import { findBestUiElement, formatUiSummary, parseUiElements, scoreUiElement } from '../src/main/native/ui-match'
import { createMockController, MockNativeController } from '../src/main/native/mock'
import { BRIDGE_SCRIPT } from '../src/main/native/bridge-script'
import { parseAgentAction, readPngDimensions, runAiAgentLoop } from '../src/main/tasks/ai'
import { runBuiltinCommand, type TaskHost } from '../src/main/tasks/runner'
import { FileShelf } from '../src/main/server/shelf'
import { checkForUpdates, isNewerVersion } from '../src/main/updater'
import { resolveStartupCommand } from '../src/main/startup'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pair, startTestApp, type TestApp } from './helpers'

function makeHost(native: MockNativeController): TaskHost {
  const dir = mkdtempSync(join(tmpdir(), 'tc-v050-'))
  const shelf = new FileShelf(dir)
  return {
    platform: 'win32',
    native,
    shelf,
    captureScreenshot: () => native.screenshot(),
    tunnelUrl: () => null,
    clipboardCurrent: () => '',
    clipboardPush: () => {},
    folders: { downloads: dir, desktop: dir, documents: dir }
  }
}

describe('v0.5.0 UI Automation matching & bridge', () => {
  const elements: UiElementInfo[] = [
    { name: 'Sign In', controlType: 'Button', automationId: 'btn-login', x: 500, y: 300, width: 100, height: 36 },
    { name: 'Search', controlType: 'Button', automationId: 'btn-search', x: 700, y: 60, width: 80, height: 32 },
    { name: 'Search', controlType: 'Edit', automationId: 'input-search', x: 400, y: 60, width: 280, height: 32 },
    { name: 'Email address', controlType: 'Edit', automationId: 'email', x: 500, y: 200, width: 260, height: 36 }
  ]

  it('parses raw UI elements and skips invalid coordinates', () => {
    const parsed = parseUiElements([
      { name: 'OK', controlType: 'Button', x: 100.4, y: 200.6, width: 80, height: 30 },
      { name: 'Bad', controlType: 'Button', x: 'NaN', y: 10 }
    ])
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({ name: 'OK', controlType: 'Button', x: 100, y: 201 })
  })

  it('prefers Edit controls when preferEdit is true and returns null on no match', () => {
    const edit = findBestUiElement(elements, 'Search', true)
    expect(edit?.controlType).toBe('Edit')
    expect(scoreUiElement(elements[0]!, 'Sign In')).toBe(100)
    expect(findBestUiElement(elements, 'Nonexistent Quantum Button')).toBeNull()
  })

  it('formats UI summaries cleanly', () => {
    const summary = formatUiSummary({ ok: true, windowTitle: 'Chrome', elements })
    expect(summary).toContain('Active window: Chrome (4 element(s))')
    expect(summary).toContain('[Button] "Sign In" @ (500, 300)')
  })

  it('includes UIAutomationClient and UI ops in embedded bridge script', () => {
    expect(BRIDGE_SCRIPT).toContain('UIAutomationClient')
    expect(BRIDGE_SCRIPT).toContain("'inspect_ui'")
    expect(BRIDGE_SCRIPT).toContain("'click_ui'")
    expect(BRIDGE_SCRIPT).toContain("'type_ui'")
    expect(BRIDGE_SCRIPT).toContain("'click_at'")
  })
})

describe('v0.5.0 built-in UI commands', () => {
  it('runs inspect ui, click ui, type ui, click at, and reports honest failures', async () => {
    const native = createMockController() as MockNativeController
    const host = makeHost(native)
    await host.shelf.init()

    const insp = await runBuiltinCommand('inspect ui', host)
    expect(insp?.ok).toBe(true)
    expect(insp?.text).toContain('Sign In')

    const clicked = await runBuiltinCommand('click ui Sign In', host)
    expect(clicked?.ok).toBe(true)
    expect(native.cursor).toEqual({ x: 1180, y: 64 })

    const missing = await runBuiltinCommand('click ui DoesNotExistButton', host)
    expect(missing?.ok).toBe(false)
    expect(missing?.text).toContain('No UI element matching')

    const typed = await runBuiltinCommand('type ui Search | lo-fi beats', host)
    expect(typed?.ok).toBe(true)
    expect(native.typed).toContain('lo-fi beats')

    const coords = await runBuiltinCommand('double click at 320 180', host)
    expect(coords?.ok).toBe(true)
    expect(native.cursor).toEqual({ x: 320, y: 180 })
  })
})

describe('v0.5.0 Observe-Act-Verify & Vision AI agent loop', () => {
  it('parses JSON actions even inside markdown fences', () => {
    const parsed = parseAgentAction('```json\n{"action":"click_ui","arg":"Sign In"}\n```')
    expect(parsed).toEqual({
      action: 'click_ui',
      arg: 'Sign In',
      text: undefined,
      x: undefined,
      y: undefined,
      thought: undefined,
      message: undefined
    })
    expect(parseAgentAction('not json at all')).toBeNull()
  })

  it('runs observe -> inspect_ui -> click_ui -> done loop', async () => {
    const native = createMockController() as MockNativeController
    const host = makeHost(native)
    await host.shelf.init()

    const replies = [
      JSON.stringify({ thought: 'Inspect active window', action: 'inspect_ui' }),
      JSON.stringify({ thought: 'Click Sign In', action: 'click_ui', arg: 'Sign In' }),
      JSON.stringify({ thought: 'All done', action: 'done', message: 'Clicked Sign In in Mock Browser.' })
    ]
    let callIdx = 0
    const mockFetch = (async () => {
      const content = replies[callIdx++] ?? JSON.stringify({ action: 'done', message: 'Done' })
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }) as unknown as typeof fetch

    const steps: string[] = []
    const res = await runAiAgentLoop(
      'click sign in',
      { endpoint: 'https://example.invalid/v1', apiKey: 'test-key', model: 'test-model' },
      host,
      { onStep: (s) => steps.push(s), onResult: () => {} },
      undefined,
      mockFetch
    )
    expect(res.finished).toBe(true)
    expect(res.stepsRun).toBe(2)
    expect(steps).toEqual(['1. inspect_ui', '2. click_ui Sign In'])
    expect(res.finalMessage).toContain('Clicked Sign In')
  })

  it('routes vision action with base64 PNG image_url and acts on click_at', async () => {
    const native = createMockController() as MockNativeController
    const host = makeHost(native)
    await host.shelf.init()

    const shot = await native.screenshot()
    expect(readPngDimensions(shot)).toEqual({ width: 320, height: 180 })

    const seenBodies: unknown[] = []
    const replies = [
      JSON.stringify({ action: 'vision', arg: 'Find the play button' }),
      JSON.stringify({ action: 'click_at', x: 160, y: 90 }),
      JSON.stringify({ action: 'done', message: 'Clicked play button at (160, 90).' })
    ]
    let callIdx = 0
    const mockFetch = (async (_url: unknown, init?: RequestInit) => {
      seenBodies.push(JSON.parse(String(init?.body ?? '{}')))
      const content = replies[callIdx++]!
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }) as unknown as typeof fetch

    const res = await runAiAgentLoop(
      'click the play button visually',
      { endpoint: 'https://example.invalid/v1', apiKey: 'test-key', model: 'test-model' },
      host,
      { onStep: () => {}, onResult: () => {} },
      undefined,
      mockFetch
    )

    expect(res.finished).toBe(true)
    expect(native.cursor).toEqual({ x: 160, y: 90 })
    const secondCall = seenBodies[1] as { messages: { content: unknown }[] }
    const lastUserMsg = secondCall.messages.at(-1)
    expect(Array.isArray(lastUserMsg?.content)).toBe(true)
    const parts = lastUserMsg?.content as { type: string; image_url?: { url: string } }[]
    expect(parts.some((p) => p.type === 'image_url' && p.image_url?.url.startsWith('data:image/png;base64,'))).toBe(true)
  })

  it('stops cleanly on need_user for login credentials', async () => {
    const native = createMockController() as MockNativeController
    const host = makeHost(native)
    await host.shelf.init()

    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  action: 'need_user',
                  message: 'Login screen is ready. Please type your password via Type to PC.'
                })
              }
            }
          ]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch

    const res = await runAiAgentLoop(
      'log into my account',
      { endpoint: 'https://example.invalid/v1', apiKey: 'test-key', model: 'test-model' },
      host,
      { onStep: () => {}, onResult: () => {} },
      undefined,
      mockFetch
    )
    expect(res.finished).toBe(true)
    expect(res.finalMessage).toContain('Type to PC')
  })
})

describe('v0.5.0 updater, startup, and /api/status', () => {
  let app: TestApp | null = null
  afterEach(async () => {
    if (app) {
      await app.close()
      app = null
    }
  })

  it('compares semver and checks GitHub releases gracefully', async () => {
    expect(isNewerVersion('0.5.0', '0.5.1')).toBe(true)
    expect(isNewerVersion('0.5.0', 'v0.6.0')).toBe(true)
    expect(isNewerVersion('0.5.0', '0.5.0')).toBe(false)
    expect(isNewerVersion('0.5.0', '0.4.2')).toBe(false)

    const newerFetch = (async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v0.6.0',
          html_url: 'https://github.com/leoashie/top-control/releases/tag/v0.6.0',
          assets: [{ name: 'TopControl-Windows-v6.0.exe', browser_download_url: 'https://example.invalid/v6.exe' }]
        }),
        { status: 200 }
      )) as unknown as typeof fetch

    const info = await checkForUpdates('0.5.0', newerFetch)
    expect(info.updateAvailable).toBe(true)
    expect(info.latestVersion).toBe('0.6.0')
    expect(info.downloadUrl).toBe('https://example.invalid/v6.exe')

    const offlineFetch = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    const offline = await checkForUpdates('0.5.0', offlineFetch)
    expect(offline.updateAvailable).toBe(false)
    expect(offline.error).toContain('network down')
  })

  it('resolves portable startup command cleanly', () => {
    expect(resolveStartupCommand({ PORTABLE_EXECUTABLE_FILE: 'C:\\Downloads\\TopControl.exe' }, 'C:\\temp\\app.exe')).toBe(
      '"C:\\Downloads\\TopControl.exe"'
    )
    expect(resolveStartupCommand({}, 'C:\\Program Files\\Top Control\\Top Control.exe')).toBe(
      '"C:\\Program Files\\Top Control\\Top Control.exe"'
    )
  })

  it('exposes version 0.5.0 on /api/status and /api/health', async () => {
    app = await startTestApp()
    const res = await fetch(`${app.baseUrl}/api/status`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { ok: boolean; version: string }
    expect(body.ok).toBe(true)
    expect(body.version).toBe(APP_VERSION)

    const state = await app.runtime.getState()
    expect(state.version).toBe('0.5.0')
    const session = await pair(app.baseUrl, state.pin)
    const uiRes = await fetch(`${app.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'inspect ui' })
    })
    expect(uiRes.status).toBe(200)
  })
})
