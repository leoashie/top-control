import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMockController } from './mock'
import { PowerShellBridge, PowerShellNativeController } from './powershell'
import type { NativeController } from './types'
import { BRIDGE_SCRIPT } from './bridge-script'

export interface NativeStatus {
  platform: NodeJS.Platform
  backend: 'powershell' | 'mock'
  mocked: boolean
  error?: string
}

let status: NativeStatus = { platform: process.platform, backend: 'mock', mocked: true }

export function getNativeStatus(): NativeStatus {
  return { ...status }
}

/** Write the embedded bridge script to a temp .ps1 (UTF-8 BOM so Windows PowerShell 5 reads it as UTF-8). */
export function writeBridgeScriptFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'topcontrol-bridge-'))
  const file = join(dir, 'bridge.ps1')
  writeFileSync(file, '\uFEFF' + BRIDGE_SCRIPT, 'utf8')
  return file
}

export async function createNativeController(
  platform: NodeJS.Platform = process.platform
): Promise<NativeController> {
  if (process.env.NOTCH_MOCK_NATIVE === '1' || platform !== 'win32') {
    status = { platform, backend: 'mock', mocked: true }
    console.log('[native] backend=mock mocked=true platform=' + platform)
    return createMockController()
  }
  const bridge = new PowerShellBridge('powershell.exe', writeBridgeScriptFile())
  try {
    await bridge.start()
    await bridge.call({ op: 'ping' })
    status = { platform, backend: 'powershell', mocked: false }
    console.log('[native] backend=powershell mocked=false (persistent PowerShell bridge ready)')
    return new PowerShellNativeController(bridge)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // Never silently pretend to control the PC: keep the bridge controller (it retries on each call)
    // and report the failure loudly.
    status = { platform, backend: 'powershell', mocked: false, error: message }
    console.error('[native] backend=powershell mocked=false but bridge failed to start: ' + message)
    return new PowerShellNativeController(bridge)
  }
}

export type { NativeController, NativeEvent } from './types'
