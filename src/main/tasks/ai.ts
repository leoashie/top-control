import type { BrowseFile, WindowInfo } from '../../shared/protocol'
import { formatUiSummary } from '../native/ui-match'
import { runBuiltinCommand, type TaskHost } from './runner'
import type { AiSettings } from './settings'

export interface AiStep {
  action: string
  arg?: string
  text?: string
  x?: number
  y?: number
  thought?: string
  message?: string
}

export interface StepOutcome {
  ok: boolean
  text: string
  imageId?: string
  windows?: WindowInfo[]
  files?: BrowseFile[]
  screenshotBase64?: string
  screenshotWidth?: number
  screenshotHeight?: number
}

export interface AgentLoopCallbacks {
  onStep: (label: string) => void
  onResult: (outcome: StepOutcome) => void
}

export const MAX_AGENT_STEPS = 8

const BLOCKED_SHELL = [
  /\brm\s+-rf\b/i,
  /\bdel\s+\/s\b/i,
  /\bformat\s+[a-z]:/i,
  /\bremove-item\b.*-recurse.*-force/i,
  /\breg\s+delete\b/i,
  /\bbcdedit\b/i,
  /\bdiskpart\b/i
]

function blocked(command: string): boolean {
  return BLOCKED_SHELL.some((pattern) => pattern.test(command))
}

export function readPngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null
  if (buf[0] !== 137 || buf[1] !== 80 || buf[2] !== 78 || buf[3] !== 71) return null
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  if (width <= 0 || height <= 0 || width > 16000 || height > 16000) return null
  return { width, height }
}

export function parseAgentAction(raw: string): AiStep | null {
  const cleaned = raw
    .trim()
    .replace(/^\`\`\`(?:json)?\s*/i, '')
    .replace(/\s*\`\`\`$/, '')
    .trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) {
    return null
  }
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>
    if (typeof parsed.action !== 'string' || !parsed.action.trim()) {
      return null
    }
    return {
      action: parsed.action.trim().toLowerCase(),
      arg: parsed.arg !== undefined && parsed.arg !== null ? String(parsed.arg) : undefined,
      text: parsed.text !== undefined && parsed.text !== null ? String(parsed.text) : undefined,
      x: typeof parsed.x === 'number' ? parsed.x : undefined,
      y: typeof parsed.y === 'number' ? parsed.y : undefined,
      thought: typeof parsed.thought === 'string' ? parsed.thought : undefined,
      message: typeof parsed.message === 'string' ? parsed.message : undefined
    }
  } catch {
    return null
  }
}

export function isAiAvailable(settings: AiSettings): boolean {
  if (settings.apiKey.trim().length > 0) return true
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(settings.endpoint.trim())
}

const AGENT_SYSTEM_PROMPT = [
  'You are Top Control, an honest Windows PC control agent running an observe -> act -> verify loop (max 8 steps).',
  'Reply with ONE valid JSON object ONLY (no markdown, no extra text).',
  'Schema: {"thought":"short reason","action":"<action>","arg":"...","text":"...","x":0,"y":0,"message":"..."}',
  'Available actions:',
  '- open (arg: app name or URL), focus (arg: window name), close (arg: window name), kill (arg: process)',
  '- inspect_ui (lists interactive buttons/inputs/links with exact x,y coordinates in the active foreground window)',
  '- click_ui (arg: element name), type_ui (arg: field name, text: text to type)',
  '- click_at / double_click_at / right_click_at (x: integer, y: integer)',
  '- vision (arg: what to look for; captures a screenshot and sends it to you visually — use if inspect_ui has no elements or you need visual coordinates)',
  '- type (arg: text), press / hotkey (arg: enter|tab|escape|ctrl+l|alt+f4|...), scroll (arg: up|down), wait (arg: ms)',
  '- install (arg: app), find (arg: filename), shell (arg: safe PowerShell), windows, screenshot, google (arg), youtube (arg)',
  '- volume (arg: 0-100), volume up, volume down, mute, unmute, play, pause, next, prev, brightness (arg: 0-100), clipboard, copy, paste, lock, sleep',
  '- need_user (message: explain what is open/ready and ask the user to enter private credentials or finish a sensitive step via Type to PC)',
  '- done (message: concise honest summary of what actually happened)',
  'STRICT RULES:',
  '1. NEVER claim success unless the tool observation confirmed ok:true.',
  '2. NEVER guess or invent passwords/logins. If a task needs logging into an account without credentials provided, open/focus the app to the login screen, then return {"action":"need_user","message":"..."} telling the user what is ready and to type/paste credentials using Type to PC.',
  '3. After opening an app, use wait + inspect_ui (or vision) before clicking inside it.',
  '4. Finish with done or need_user as soon as the task is complete or blocked.'
].join('\n')

export async function planAiSteps(
  task: string,
  settings: AiSettings,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<AiStep[]> {
  const endpoint = settings.endpoint.replace(/\/$/, '') + '/chat/completions'
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (settings.apiKey) {
    headers.authorization = 'Bearer ' + settings.apiKey
  }
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model: settings.model,
      temperature: 0.1,
      messages: [
        {
          role: 'system',
          content:
            'You control a Windows PC. Reply with JSON only: {"steps":[{"action":"open|install|find|apps|inspect_ui|click_ui|type_ui|click_at|screenshot|shell|run|windows|lock|sleep|shutdown|restart|battery|ip|wifi|disk|uptime|type|click|right click|scroll up|scroll down|google|youtube|focus|close|kill|volume|volume up|volume down|mute|unmute|play|pause|next|prev|brightness|press|copy|paste|clipboard|files|status|wait","arg":"..."}]}. Use at most 5 steps. Prefer built-in actions. For shell, use safe PowerShell. Never claim success yourself; the PC reports the real result of each step.'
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

export async function executeAiStep(step: AiStep, host: TaskHost): Promise<StepOutcome> {
  const action = step.action.toLowerCase().trim()
  const arg = step.arg ?? ''

  if ((action === 'shell' || action === 'run' || action === 'powershell') && blocked(arg)) {
    return { ok: false, text: `Blocked unsafe command: ${arg}` }
  }
  if (action === 'inspect_ui' || action === 'inspect ui') {
    const inspected = await host.native.inspectUi()
    return { ok: inspected.ok, text: formatUiSummary(inspected, 40) }
  }
  if (action === 'click_ui' || action === 'click ui') {
    const res = await host.native.clickUi(arg)
    return { ok: res.ok, text: res.message }
  }
  if (action === 'type_ui' || action === 'type ui') {
    let field = arg
    let value = step.text ?? ''
    if (!value && arg.includes('|')) {
      const idx = arg.indexOf('|')
      field = arg.slice(0, idx).trim()
      value = arg.slice(idx + 1).trim()
    }
    const res = await host.native.typeUi(field, value)
    return { ok: res.ok, text: res.message }
  }
  if (action === 'click_at' || action === 'double_click_at' || action === 'right_click_at') {
    const x = typeof step.x === 'number' ? step.x : Number(arg.split(/[\s,]+/)[0])
    const y = typeof step.y === 'number' ? step.y : Number(arg.split(/[\s,]+/)[1])
    const mode = action === 'double_click_at' ? 'double' : action === 'right_click_at' ? 'right' : 'left'
    const res = await host.native.clickAt(x, y, mode)
    return { ok: res.ok, text: res.message }
  }
  if (action === 'vision') {
    try {
      const png = await host.captureScreenshot()
      const dims = readPngDimensions(png)
      const item = await host.shelf.addBuffer(`vision-${Date.now()}.png`, png, 'pc', 'image/png')
      return {
        ok: true,
        text: dims
          ? `Captured screen (${dims.width}x${dims.height}) for visual inspection.`
          : 'Captured screen for visual inspection.',
        imageId: item.id,
        screenshotBase64: png.toString('base64'),
        screenshotWidth: dims?.width,
        screenshotHeight: dims?.height
      }
    } catch (error) {
      return {
        ok: false,
        text: 'Could not capture screenshot: ' + (error instanceof Error ? error.message : String(error))
      }
    }
  }
  if (action === 'type') {
    await host.native.typeText(arg || step.text || '')
    const typed = arg || step.text || ''
    return { ok: true, text: `Typed ${typed.length} character(s).` }
  }
  if (action === 'hotkey' || action === 'press') {
    await host.native.pressCombo(arg)
    return { ok: true, text: `Pressed ${arg}.` }
  }
  if (action === 'scroll') {
    const dir = arg.toLowerCase().includes('up') ? -3 : 3
    await host.native.scroll(dir)
    return { ok: true, text: dir < 0 ? 'Scrolled up.' : 'Scrolled down.' }
  }
  if (action === 'click') {
    const btn = arg === 'right' ? 'right' : 'left'
    await host.native.click(btn)
    return { ok: true, text: `Clicked ${btn}.` }
  }
  if (action === 'find_file') {
    const result = await runBuiltinCommand(`find ${arg}`, host)
    return result ? { ok: result.ok !== false, ...result } : { ok: false, text: `Could not search for ${arg}` }
  }

  const mapped = `${action}${arg ? ` ${arg}` : ''}`
  if (!mapped) {
    return { ok: false, text: `Unknown AI action: ${step.action}` }
  }
  const result = await runBuiltinCommand(mapped, host)
  if (!result) {
    return { ok: false, text: `Unsupported action: ${mapped}` }
  }
  return { ok: result.ok !== false, ...result }
}

type ChatMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[]
}

export async function runAiAgentLoop(
  task: string,
  settings: AiSettings,
  host: TaskHost,
  callbacks: AgentLoopCallbacks,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<{ finished: boolean; finalMessage: string; stepsRun: number }> {
  const endpoint = settings.endpoint.replace(/\/$/, '') + '/chat/completions'
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (settings.apiKey) {
    headers.authorization = 'Bearer ' + settings.apiKey
  }

  // Initial observation: list open windows so the model has immediate PC context
  let initialContext = 'Open windows: none'
  try {
    const wins = await host.native.listWindows()
    if (wins.length > 0) {
      initialContext =
        'Open windows: ' +
        wins
          .slice(0, 15)
          .map((w) => `${w.process} ("${w.title}")`)
          .join(', ')
    }
  } catch {
    // ignore
  }

  const messages: ChatMessage[] = [
    { role: 'system', content: AGENT_SYSTEM_PROMPT },
    { role: 'user', content: `User request: ${task}\n${initialContext}` }
  ]

  let stepsRun = 0
  let lastObservation = ''

  for (let stepIndex = 1; stepIndex <= MAX_AGENT_STEPS; stepIndex += 1) {
    if (signal?.aborted) {
      return { finished: false, finalMessage: 'Stopped.', stepsRun }
    }

    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model: settings.model,
        temperature: 0.1,
        max_tokens: 512,
        messages
      })
    })
    if (!response.ok) {
      throw new Error(`AI request failed (${response.status})`)
    }
    const body = (await response.json()) as { choices?: { message?: { content?: string } }[] }
    const content = body.choices?.[0]?.message?.content ?? ''
    const action = parseAgentAction(content)
    if (!action) {
      return {
        finished: false,
        finalMessage: content.trim() || 'The model did not return a valid action.',
        stepsRun
      }
    }

    messages.push({ role: 'assistant', content })

    if (action.action === 'done' || action.action === 'need_user') {
      const msg = action.message?.trim() || action.arg?.trim() || lastObservation || 'Finished.'
      return { finished: true, finalMessage: msg, stepsRun }
    }

    stepsRun += 1
    const labelArg =
      action.action === 'type_ui'
        ? `${action.arg ?? ''} | ${action.text ?? ''}`
        : action.action === 'click_at' || action.action === 'double_click_at' || action.action === 'right_click_at'
          ? `${action.x ?? ''}, ${action.y ?? ''}`
          : action.arg ?? ''
    callbacks.onStep(`${stepsRun}. ${action.action}${labelArg ? ` ${labelArg}` : ''}`)

    const outcome = await executeAiStep(action, host)
    lastObservation = outcome.text
    callbacks.onResult(outcome)

    if (outcome.screenshotBase64) {
      const dimNote =
        outcome.screenshotWidth && outcome.screenshotHeight
          ? `Screen resolution is ${outcome.screenshotWidth}x${outcome.screenshotHeight}. Give exact pixel x,y coordinates within this resolution if using click_at.`
          : ''
      messages.push({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Observation (ok=${outcome.ok}): ${outcome.text}\n${dimNote}\nDecide your next single JSON action.`
          },
          {
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${outcome.screenshotBase64}` }
          }
        ]
      })
    } else {
      messages.push({
        role: 'user',
        content: `Observation (ok=${outcome.ok}): ${outcome.text}\nDecide your next single JSON action.`
      })
    }
  }

  return {
    finished: false,
    finalMessage: lastObservation
      ? `Reached max ${MAX_AGENT_STEPS} steps. Last result: ${lastObservation}`
      : `Reached max ${MAX_AGENT_STEPS} steps.`,
    stepsRun
  }
}
