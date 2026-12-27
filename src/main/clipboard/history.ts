import { randomUUID } from 'node:crypto'
import { CLIPBOARD_HISTORY_LIMIT, type ClipboardEntry } from '../../shared/protocol'

export interface ClipboardAdapter {
  readText(): string
  writeText(text: string): void
}

export class MemoryClipboard implements ClipboardAdapter {
  private text = ''

  readText(): string {
    return this.text
  }

  writeText(text: string): void {
    this.text = text
  }
}

export class ClipboardHistory {
  private entries: ClipboardEntry[] = []
  private lastSeen = ''

  constructor(
    private readonly adapter: ClipboardAdapter,
    private readonly limit = CLIPBOARD_HISTORY_LIMIT
  ) {}

  list(): ClipboardEntry[] {
    return [...this.entries]
  }

  current(): string {
    return this.adapter.readText()
  }

  captureFromSystem(): ClipboardEntry | null {
    const text = this.adapter.readText()
    if (!text || text === this.lastSeen) {
      return null
    }
    this.lastSeen = text
    return this.push(text, false)
  }

  push(text: string, writeSystem = true): ClipboardEntry | null {
    const trimmed = text.replace(/\u0000/g, '')
    if (!trimmed) {
      return null
    }
    if (writeSystem) {
      this.adapter.writeText(trimmed)
      this.lastSeen = trimmed
    }
    const existing = this.entries.find((entry) => entry.text === trimmed)
    if (existing) {
      this.entries = [existing, ...this.entries.filter((entry) => entry.id !== existing.id)]
      return existing
    }
    const entry: ClipboardEntry = {
      id: randomUUID(),
      text: trimmed,
      createdAt: Date.now()
    }
    this.entries = [entry, ...this.entries].slice(0, this.limit)
    return entry
  }

  copy(id: string): ClipboardEntry | null {
    const entry = this.entries.find((item) => item.id === id)
    if (!entry) {
      return null
    }
    this.adapter.writeText(entry.text)
    this.lastSeen = entry.text
    this.entries = [entry, ...this.entries.filter((item) => item.id !== id)]
    return entry
  }
}
