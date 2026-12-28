import type { UiElementInfo, UiInspectResult } from '../../shared/protocol'

const EDIT_TYPES = new Set(['edit', 'document', 'combobox', 'textbox'])

function norm(value: string | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function scoreUiElement(el: UiElementInfo, query: string, preferEdit = false): number {
  const q = norm(query)
  if (!q) return 0
  const name = norm(el.name)
  const autoId = norm(el.automationId)
  const type = norm(el.controlType)
  let score = 0

  if (name === q || autoId === q) {
    score = 100
  } else if (name && name.startsWith(q)) {
    score = 82
  } else if (autoId && autoId.startsWith(q)) {
    score = 78
  } else if (name && name.includes(q)) {
    score = 68
  } else if (autoId && autoId.includes(q)) {
    score = 62
  } else {
    const qWords = q.split(' ').filter(Boolean)
    const target = [name, autoId, type].filter(Boolean).join(' ')
    if (qWords.length > 0 && target) {
      let hits = 0
      for (const word of qWords) {
        if (target.includes(word)) hits += 1
      }
      if (hits > 0) {
        score = Math.round((hits / qWords.length) * 58)
      }
    }
  }

  if (score > 0 && preferEdit && EDIT_TYPES.has(type)) {
    score += 15
  }
  return score
}

export function findBestUiElement(
  elements: UiElementInfo[],
  query: string,
  preferEdit = false
): UiElementInfo | null {
  let best: UiElementInfo | null = null
  let bestScore = 0
  for (const el of elements) {
    const score = scoreUiElement(el, query, preferEdit)
    if (score > bestScore) {
      bestScore = score
      best = el
    }
  }
  return bestScore >= 25 ? best : null
}

export function parseUiElements(raw: unknown): UiElementInfo[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : []
  const out: UiElementInfo[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const x = Number(rec.x)
    const y = Number(rec.y)
    const width = Number(rec.width ?? 0)
    const height = Number(rec.height ?? 0)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    out.push({
      name: String(rec.name ?? '').trim(),
      controlType: String(rec.controlType ?? 'Control').trim(),
      automationId: rec.automationId ? String(rec.automationId).trim() : undefined,
      x: Math.round(x),
      y: Math.round(y),
      width: Math.max(0, Math.round(width)),
      height: Math.max(0, Math.round(height))
    })
  }
  return out
}

export function formatUiSummary(result: UiInspectResult, maxElements = 35): string {
  if (!result.ok) {
    return result.error || 'Could not inspect active window UI.'
  }
  const title = result.windowTitle || 'Active window'
  if (result.elements.length === 0) {
    return 'Active window "' + title + '" has no exposed UI Automation elements.'
  }
  const lines = result.elements.slice(0, maxElements).map((el, idx) => {
    const label = el.name || el.automationId || '(unlabeled)'
    return (idx + 1) + '. [' + el.controlType + '] "' + label + '" @ (' + el.x + ', ' + el.y + ')'
  })
  const extra =
    result.elements.length > maxElements
      ? '\n…and ' + (result.elements.length - maxElements) + ' more element(s).'
      : ''
  return 'Active window: ' + title + ' (' + result.elements.length + ' element(s))\n' + lines.join('\n') + extra
}
