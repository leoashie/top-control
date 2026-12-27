import { createMockController } from './mock'
import type { NativeController } from './types'
import { createWindowsController } from './windows'

export async function createNativeController(
  platform: NodeJS.Platform = process.platform
): Promise<NativeController> {
  if (platform === 'win32' && process.env.NOTCH_MOCK_NATIVE !== '1') {
    try {
      return await createWindowsController()
    } catch (error) {
      console.warn('Windows native input unavailable, using mock controller', error)
    }
  }
  return createMockController()
}

export type { NativeController, NativeEvent } from './types'
