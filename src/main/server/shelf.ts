import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, copyFile, stat, unlink } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { MAX_UPLOAD_BYTES, type ShelfItem, type ShelfSource } from '../../shared/protocol'

const INDEX_FILE = 'index.json'

export function sanitizeFilename(input: string): string {
  const base = basename(input.replace(/\\/g, '/')).replace(/\u0000/g, '')
  const cleaned = base
    .replace(/[<>:"|?*]/g, '_')
    .replace(/^\.+$/, '')
    .trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'upload.bin'
  }
  return cleaned.slice(0, 180)
}

export function assertSafeId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{8,80}$/.test(id)
}

function guessMime(name: string): string {
  const ext = extname(name).toLowerCase()
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.json': 'application/json',
    '.zip': 'application/zip',
    '.mp4': 'video/mp4',
    '.mp3': 'audio/mpeg'
  }
  return map[ext] ?? 'application/octet-stream'
}

export class FileShelf {
  private items: ShelfItem[] = []

  constructor(private readonly dir: string) {}

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    try {
      const raw = await readFile(join(this.dir, INDEX_FILE), 'utf8')
      const parsed = JSON.parse(raw) as ShelfItem[]
      if (Array.isArray(parsed)) {
        this.items = parsed.filter((item) => item && assertSafeId(item.id))
      }
    } catch {
      this.items = []
    }
  }

  list(): ShelfItem[] {
    return [...this.items].sort((a, b) => b.createdAt - a.createdAt)
  }

  get(id: string): ShelfItem | undefined {
    if (!assertSafeId(id)) {
      return undefined
    }
    return this.items.find((item) => item.id === id)
  }

  filePath(item: ShelfItem): string {
    return join(this.dir, `${item.id}_${item.name}`)
  }

  async addBuffer(name: string, data: Buffer, source: ShelfSource, mime?: string): Promise<ShelfItem> {
    if (data.length > MAX_UPLOAD_BYTES) {
      throw Object.assign(new Error('File too large'), { status: 413 })
    }
    const safeName = sanitizeFilename(name)
    const item: ShelfItem = {
      id: randomUUID(),
      name: safeName,
      size: data.length,
      mime: mime && mime !== 'application/octet-stream' ? mime : guessMime(safeName),
      source,
      createdAt: Date.now()
    }
    await writeFile(this.filePath(item), data)
    this.items.unshift(item)
    await this.persist()
    return item
  }

  async addFromPath(filePath: string, source: ShelfSource = 'pc'): Promise<ShelfItem> {
    const info = await stat(filePath)
    if (!info.isFile()) {
      throw new Error('Only files can be added to the shelf')
    }
    if (info.size > MAX_UPLOAD_BYTES) {
      throw Object.assign(new Error('File too large'), { status: 413 })
    }
    const safeName = sanitizeFilename(filePath)
    const item: ShelfItem = {
      id: randomUUID(),
      name: safeName,
      size: info.size,
      mime: guessMime(safeName),
      source,
      createdAt: Date.now()
    }
    await copyFile(filePath, this.filePath(item))
    this.items.unshift(item)
    await this.persist()
    return item
  }

  async read(id: string): Promise<{ item: ShelfItem; data: Buffer } | null> {
    const item = this.get(id)
    if (!item) {
      return null
    }
    const data = await readFile(this.filePath(item))
    return { item, data }
  }

  async remove(id: string): Promise<boolean> {
    const item = this.get(id)
    if (!item) {
      return false
    }
    this.items = this.items.filter((entry) => entry.id !== id)
    try {
      await unlink(this.filePath(item))
    } catch {
      // already gone
    }
    await this.persist()
    return true
  }

  private async persist(): Promise<void> {
    await writeFile(join(this.dir, INDEX_FILE), JSON.stringify(this.items, null, 2), 'utf8')
  }
}
