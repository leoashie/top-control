import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

function crc32(buf) {
  let crc = 0xffffffff
  for (const byte of buf) {
    crc ^= byte
    for (let i = 0; i < 8; i += 1) {
      const mask = -(crc & 1)
      crc = (crc >>> 1) ^ (0xedb88320 & mask)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function createIcon(size = 256) {
  const raw = Buffer.alloc((size * 3 + 1) * size)
  const scale = size / 256
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 3 + 1)
    raw[row] = 0
    for (let x = 0; x < size; x += 1) {
      const i = row + 1 + x * 3
      const cx = x - size / 2
      const cy = y - size / 2
      const inPill = Math.abs(cx) < 92 * scale && Math.abs(cy) < 28 * scale
      const inDot = (x - 78 * scale) ** 2 + (y - 128 * scale) ** 2 < 36 * scale * scale
      if (inDot) {
        raw[i] = 125
        raw[i + 1] = 255
        raw[i + 2] = 195
      } else if (inPill) {
        raw[i] = 12
        raw[i + 1] = 12
        raw[i + 2] = 16
      } else {
        raw[i] = 7
        raw[i + 1] = 7
        raw[i + 2] = 9
      }
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function pngToIco(png, size) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(1, 4)
  const entry = Buffer.alloc(16)
  entry[0] = size >= 256 ? 0 : size
  entry[1] = size >= 256 ? 0 : size
  entry.writeUInt16LE(1, 4)
  entry.writeUInt16LE(32, 6)
  entry.writeUInt32LE(png.length, 8)
  entry.writeUInt32LE(22, 12)
  return Buffer.concat([header, entry, png])
}

// The v4 3D box logo assets are committed. Re-running this legacy generator would overwrite them.
if (!process.argv.includes('--legacy')) {
  console.log('Skipping: v4 3D logo assets are committed. Pass --legacy to regenerate the old flat icon.')
  process.exit(0)
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
mkdirSync(join(root, 'build'), { recursive: true })
mkdirSync(join(root, 'src', 'phone', 'public'), { recursive: true })
writeFileSync(join(root, 'build', 'icon.png'), createIcon())
const publicDir = join(root, 'src', 'phone', 'public')
writeFileSync(join(publicDir, 'favicon.png'), createIcon(64))
writeFileSync(join(publicDir, 'favicon.ico'), pngToIco(createIcon(64), 64))
writeFileSync(join(publicDir, 'apple-touch-icon.png'), createIcon(180))
writeFileSync(join(publicDir, 'icon-192.png'), createIcon(192))
writeFileSync(join(publicDir, 'icon-512.png'), createIcon(512))
writeFileSync(join(publicDir, 'logo.png'), createIcon(192))
