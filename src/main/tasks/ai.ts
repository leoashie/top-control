import type { BrowseFile, WindowInfo } from '../../shared/protocol'
import type { AiSettings } from './settings'
import { runBuiltinCommand, type TaskHost } from './runner'

export interface AiStep {
  action: string
  arg?: string
}

const BLOCKED = [/\bformat\b/i, /\bdiskpart\b/i, /\brm\s+-rf\s+\//i, /\bdel\s+\/s\b/i]

function blocked(command: string): boolean {
  return BLOCKED.some((pattern) => pattern.test(command))
}

export async function planAiSteps(task: string, settings: AiSettings, signal: AbortSignal): Promise<AiStep[]> {
  const endpoint = `${settings.endpoint.replace(/\/$/, '')}/chat/completions`
  const response = await fetch(endpoint, {
    method: 'POST',
    signal,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${settings.apiKey}`
    },
    body: JSON.stringify({
      model: settings.model,
      temperature: 0.1,
      messages: [
        {
          role: 'system',
          content:
            'You control a Windows PC. Reply with JSON only: {"steps":[{"action":"open|screenshot|shell|windows|lock|sleep|battery|ip|type|click|google|youtube|focus|close|volume|press|clipboard|files|status","arg":"..."}]}. Use at most 5 steps. Prefer built-in actions. For shell, use safe PowerShell.'
        },
        { role: 'user', content: task }
      ]
    })
  })
  if (!response.ok) {
    throw new Error(`AI request failed (${response.status})`)
  }
  const body = (await response.json()) as { choices?: { message?: { content?: string } }[] }
  const content = body.choices?.[0]?.message?.content ?? ''
  const jsonText = content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)
  const parsed = JSON.parse(jsonText) as { steps?: AiStep[] }
  return Array.isArray(parsed.steps) ? parsed.steps.slice(0, 5) : []
}

export async function executeAiStep(
  step: AiStep,
  host: TaskHost
): Promise<{ text: string; imageId?: string; windows?: WindowInfo[]; files?: BrowseFile[] }> {
  const action = step.action.toLowerCase()
  const arg = step.arg ?? ''
  if (action === 'shell' && blocked(arg)) {
    return { text: `Blocked unsafe command: ${arg}` }
  }
  if (action === 'type') {
    await host.native.typeText(arg)
    return { text: `Typed ${arg.length} character(s).` }
  }
  if (action === 'click') {
    await host.native.click(arg === 'right' ? 'right' : 'left')
    return { text: `Clicked ${arg === 'right' ? 'right' : 'left'}.` }
  }
  const mapped = [
    'open',
    'screenshot',
    'shell',
    'windows',
    'lock',
    'sleep',
    'battery',
    'ip',
    'google',
    'youtube',
    'focus',
    'close',
    'volume',
    'press',
    'clipboard',
    'files',
    'status'
  ].includes(action)
    ? `${action}${arg ? ` ${arg}` : ''}`
    : ''
  if (!mapped) {
    return { text: `Unknown AI action: ${step.action}` }
  }
  const result = await runBuiltinCommand(mapped, host)
  return result ?? { text: `Could not run ${mapped}` }
}
