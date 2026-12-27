import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { AiPublicSettings } from '../../shared/protocol'

export interface AiSettings {
  endpoint: string
  apiKey: string
  model: string
}

const DEFAULTS: AiSettings = {
  endpoint: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini'
}

export class AiSettingsStore {
  private settings: AiSettings = { ...DEFAULTS }

  constructor(private readonly filePath: string) {}

  async init(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<AiSettings>
      this.settings = {
        endpoint: String(parsed.endpoint ?? DEFAULTS.endpoint),
        apiKey: String(parsed.apiKey ?? ''),
        model: String(parsed.model ?? DEFAULTS.model)
      }
    } catch {
      this.settings = { ...DEFAULTS }
    }
  }

  get(): AiSettings {
    return { ...this.settings }
  }

  publicView(): AiPublicSettings {
    return {
      endpoint: this.settings.endpoint,
      model: this.settings.model,
      configured: Boolean(this.settings.apiKey && this.settings.endpoint && this.settings.model),
      hasKey: Boolean(this.settings.apiKey)
    }
  }

  async save(next: Partial<AiSettings>): Promise<AiPublicSettings> {
    this.settings = {
      endpoint: String(next.endpoint ?? this.settings.endpoint).replace(/\/$/, ''),
      apiKey: next.apiKey === undefined || next.apiKey === '' ? this.settings.apiKey : String(next.apiKey),
      model: String(next.model ?? this.settings.model)
    }
    await mkdir(dirname(this.filePath), { recursive: true })
    await writeFile(this.filePath, JSON.stringify(this.settings, null, 2), 'utf8')
    return this.publicView()
  }
}
