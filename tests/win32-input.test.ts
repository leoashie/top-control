import { describe, expect, it } from 'vitest'
import {
  INPUT_KEYBOARD,
  INPUT_MOUSE,
  INPUT_SIZE_X64,
  KEYEVENTF_UNICODE,
  MOUSEEVENTF_LEFTDOWN,
  MOUSEEVENTF_LEFTUP,
  writeKeyboardInput,
  writeMouseInput
} from '../src/main/native/win32-input'

describe('Win32 x64 INPUT layout', () => {
  it('uses a 40-byte INPUT with mouse fields after the 8-byte union alignment', () => {
    expect(INPUT_SIZE_X64).toBe(40)
    const down = writeMouseInput(MOUSEEVENTF_LEFTDOWN)
    const up = writeMouseInput(MOUSEEVENTF_LEFTUP)
    expect(down).toHaveLength(40)
    expect(down.readUInt32LE(0)).toBe(INPUT_MOUSE)
    expect(down.readUInt32LE(20)).toBe(MOUSEEVENTF_LEFTDOWN)
    expect(up.readUInt32LE(20)).toBe(MOUSEEVENTF_LEFTUP)
  })

  it('packs unicode keyboard SendInput events into the same x64 INPUT size', () => {
    const input = writeKeyboardInput(0x41, KEYEVENTF_UNICODE)
    expect(input).toHaveLength(40)
    expect(input.readUInt32LE(0)).toBe(INPUT_KEYBOARD)
    expect(input.readUInt16LE(10)).toBe(0x41)
    expect(input.readUInt32LE(12)).toBe(KEYEVENTF_UNICODE)
  })
})
