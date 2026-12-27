import { randomUUID } from 'node:crypto'
import { TASK_LOG_LIMIT, type TaskEvent } from '../../shared/protocol'
import { executeAiStep, planAiSteps } from './ai'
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
      if (!ai.apiKey) {
        this.push('result', UNRECOGNIZED_HELP)
        return this.list()
      }
      this.push('system', `Planning with ${ai.model}…`)
      const steps = await planAiSteps(trimmed, ai, this.abort.signal)
      if (steps.length === 0) {
        this.push('result', 'The model did not return any steps.')
        return this.list()
      }
      for (const [index, step] of steps.entries()) {
        if (this.abort.signal.aborted) {
          break
        }
        this.push('step', `${index + 1}. ${step.action}${step.arg ? ` ${step.arg}` : ''}`)
        const result = await executeAiStep(step, this.host)
        this.push('result', result.text, result.imageId, result.windows, result.files)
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
