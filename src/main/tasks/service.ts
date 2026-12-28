import { randomUUID } from 'node:crypto'
import { TASK_LOG_LIMIT, type TaskEvent } from '../../shared/protocol'
import { isAiAvailable, runAiAgentLoop } from './ai'
import { runBuiltinCommand, UNRECOGNIZED_HELP, type TaskHost } from './runner'
import type { AiSettingsStore } from './settings'

export class TaskService {
  private events: TaskEvent[] = []
  private abort: AbortController | null = null
  private running = false

  constructor(
    private readonly host: TaskHost,
    private readonly settings: AiSettingsStore,
    private readonly onEvent: (event: TaskEvent) => void
  ) {}

  list(): TaskEvent[] {
    return [...this.events]
  }

  stop(): void {
    this.abort?.abort()
    this.push('system', 'Stopped.')
  }

  async run(text: string): Promise<TaskEvent[]> {
    const trimmed = text.trim()
    if (!trimmed) {
      return this.list()
    }
    if (this.running) {
      this.push('error', 'A task is already running. Tap Stop first.')
      return this.list()
    }
    this.running = true
    this.abort = new AbortController()
    this.push('user', trimmed)
    try {
      const builtin = await runBuiltinCommand(trimmed, this.host)
      if (builtin) {
        this.push('result', builtin.text, builtin.imageId, builtin.windows, builtin.files)
        return this.list()
      }
      const ai = this.settings.get()
      if (!isAiAvailable(ai)) {
        this.push('result', UNRECOGNIZED_HELP)
        return this.list()
      }
      this.push('system', `Thinking with ${ai.model}…`)
      const outcome = await runAiAgentLoop(
        trimmed,
        ai,
        this.host,
        {
          onStep: (label) => this.push('step', label),
          onResult: (res) => this.push('result', res.text, res.imageId, res.windows, res.files)
        },
        this.abort.signal
      )
      if (outcome.finalMessage && !this.abort.signal.aborted) {
        this.push('result', outcome.finalMessage)
      }
    } catch (error) {
      if (this.abort?.signal.aborted) {
        this.push('system', 'Stopped.')
      } else {
        this.push('error', error instanceof Error ? error.message : 'Task failed')
      }
    } finally {
      this.running = false
      this.abort = null
    }
    return this.list()
  }

  private push(
    role: TaskEvent['role'],
    text: string,
    imageId?: string,
    windows?: TaskEvent['windows'],
    files?: TaskEvent['files']
  ): TaskEvent {
    const event: TaskEvent = {
      id: randomUUID(),
      role,
      text,
      imageUrl: imageId ? `/api/screenshot/${imageId}` : undefined,
      windows,
      files,
      createdAt: Date.now()
    }
    this.events = [...this.events, event].slice(-TASK_LOG_LIMIT)
    this.onEvent(event)
    return event
  }
}
