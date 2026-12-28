import { describe, expect, it } from 'vitest'
import {
  bridgeSpawnArgs,
  encodeBridgeCommand,
  findWindowMatch,
  normalizeWindowQuery,
  parseBridgeLine
} from '../src/main/native/powershell'
import { createNativeController, getNativeStatus } from '../src/main/native'
import { BRIDGE_SCRIPT } from '../src/main/native/bridge-script'

const uwpWindows = [
  { hwnd: 11, pid: 1001, title: 'Top Control', process: 'Top Control' },
  { hwnd: 22, pid: 4242, title: 'Pinterest', process: 'Pinterest' },
  { hwnd: 33, pid: 5151, title: 'WhatsApp', process: 'WhatsApp' },
  { hwnd: 44, pid: 6000, title: 'Pinterest - Google Chrome', process: 'chrome' }
]

describe('PowerShell bridge protocol', () => {
  it('encodes one JSON command per line', () => {
    const line = encodeBridgeCommand({ id: 7, op: 'move', dx: 3, dy: -2 })
    expect(line.endsWith('\n')).toBe(true)
    expect(line.trim().split('\n')).toHaveLength(1)
    expect(JSON.parse(line)).toEqual({ id: 7, op: 'move', dx: 3, dy: -2 })
  })

  it('parses replies and ignores PowerShell noise', () => {
    expect(parseBridgeLine('{"event":"ready","inputSize":40}')).toMatchObject({ event: 'ready' })
    expect(parseBridgeLine('\uFEFF{"id":2,"ok":true}')).toMatchObject({ id: 2, ok: true })
    expect(parseBridgeLine('Windows PowerShell')).toBeNull()
    expect(parseBridgeLine('{broken')).toBeNull()
  })

  it('launches powershell with a hidden, non-interactive profile-free command', () => {
    expect(bridgeSpawnArgs()).toEqual(['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'])
    expect(bridgeSpawnArgs('C:\\tmp\\bridge.ps1')).toContain('-File')
  })

  it('compiles the C# bridge once and covers input, windows, UWP and WM_CLOSE', () => {
    expect(BRIDGE_SCRIPT.match(/Add-Type -TypeDefinition/g)?.length).toBe(1)
    for (const symbol of [
      'SendInput',
      'keybd_event',
      'mouse_event',
      'GetCursorPos',
      'SetCursorPos',
      'EnumWindows',
      'IsWindowVisible',
      'GetWindowText',
      'GetWindowThreadProcessId',
      'SetForegroundWindow',
      'ShowWindow',
      'PostMessage',
      'LockWorkStation',
      'ApplicationFrameHost',
      'WM_CLOSE = 0x0010',
      'ReadLine()'
    ]) {
      expect(BRIDGE_SCRIPT).toContain(symbol)
    }
  })
})

describe('window matching for close/focus', () => {
  it('matches "Pinterest app" to the Pinterest UWP window', () => {
    expect(findWindowMatch(uwpWindows, 'Pinterest app')?.hwnd).toBe(22)
    expect(findWindowMatch(uwpWindows, 'Pinterest')?.hwnd).toBe(22)
    expect(findWindowMatch(uwpWindows, 'pinterest window')?.hwnd).toBe(22)
    expect(findWindowMatch(uwpWindows, 'the WhatsApp application')?.hwnd).toBe(33)
  })

  it('strips filler words and matches pid', () => {
    expect(normalizeWindowQuery('Pinterest app')).toContain('pinterest')
    expect(findWindowMatch(uwpWindows, '5151')?.title).toBe('WhatsApp')
    expect(findWindowMatch(uwpWindows, 'Notepad')).toBeUndefined()
  })
})

describe('native controller selection', () => {
  it('uses the mock controller off Windows and reports it', async () => {
    const native = await createNativeController('linux')
    expect(native.mocked).toBe(true)
    expect(getNativeStatus()).toMatchObject({ backend: 'mock', mocked: true })
  })
})
