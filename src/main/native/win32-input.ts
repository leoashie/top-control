export const INPUT_MOUSE = 0
export const INPUT_KEYBOARD = 1
export const INPUT_SIZE_X64 = 40

export const MOUSEEVENTF_LEFTDOWN = 0x0002
export const MOUSEEVENTF_LEFTUP = 0x0004
export const MOUSEEVENTF_RIGHTDOWN = 0x0008
export const MOUSEEVENTF_RIGHTUP = 0x0010
export const MOUSEEVENTF_WHEEL = 0x0800

export const KEYEVENTF_KEYUP = 0x0002
export const KEYEVENTF_UNICODE = 0x0004

export function writeMouseInput(flags: number, data = 0, dx = 0, dy = 0): Buffer {
  const buf = Buffer.alloc(INPUT_SIZE_X64)
  buf.writeUInt32LE(INPUT_MOUSE, 0)
  buf.writeInt32LE(dx, 8)
  buf.writeInt32LE(dy, 12)
  buf.writeUInt32LE(data >>> 0, 16)
  buf.writeUInt32LE(flags, 20)
  return buf
}

export function writeKeyboardInput(scan: number, flags: number): Buffer {
  const buf = Buffer.alloc(INPUT_SIZE_X64)
  buf.writeUInt32LE(INPUT_KEYBOARD, 0)
  buf.writeUInt16LE(0, 8)
  buf.writeUInt16LE(scan, 10)
  buf.writeUInt32LE(flags, 12)
  return buf
}
