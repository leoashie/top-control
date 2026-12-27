export interface LaunchCandidate {
  name: string
  path: string
  kind: 'path' | 'shortcut' | 'desktop' | 'store' | 'apppath' | 'command' | 'downloads' | string
  target?: string
}

const FILLER = new Set([
  'the',
  'my',
  'a',
  'an',
  'official',
  'app',
  'apps',
  'application',
  'program',
  'software',
  'browser',
  'detect',
  'window',
  'file',
  'folder',
  'please',
  'latest'
])

export function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/\.(exe|msi|lnk|url|bat|cmd|appref-ms)$/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
}

export function significantTokens(value: string): string[] {
  const tokens = tokenize(value)
  const significant = tokens.filter((token) => !FILLER.has(token))
  return significant.length > 0 ? significant : tokens
}

function tokenHit(queryToken: string, candidateTokens: string[], compactCandidate: string): boolean {
  if (candidateTokens.includes(queryToken)) {
    return true
  }
  if (queryToken.length >= 3 && compactCandidate.includes(queryToken)) {
    return true
  }
  return candidateTokens.some(
    (candidate) =>
      candidate.length >= 3 &&
      queryToken.length >= 3 &&
      (candidate.startsWith(queryToken) || queryToken.startsWith(candidate))
  )
}

export function scoreCandidate(query: string, candidateName: string): number {
  const queryTokens = significantTokens(query)
  const candidateTokens = significantTokens(candidateName)
  if (queryTokens.length === 0 || candidateTokens.length === 0) {
    return 0
  }
  const compactQuery = queryTokens.join('')
  const compactCandidate = candidateTokens.join('')
  if (compactQuery === compactCandidate) {
    return 100
  }
  const hits = queryTokens.filter((token) => tokenHit(token, candidateTokens, compactCandidate))
  if (hits.length === queryTokens.length) {
    // Prefer tighter names, but still accept versioned installer names.
    const extra = Math.max(0, candidateTokens.length - queryTokens.length)
    return Math.max(70, 95 - extra * 2)
  }
  if (compactCandidate.includes(compactQuery) && compactQuery.length >= 4) {
    return 78
  }
  const ratio = hits.length / queryTokens.length
  if (hits.length > 0 && ratio >= 0.5) {
    return Math.round(ratio * 55)
  }
  return 0
}

export const MATCH_THRESHOLD = 65

export function rankCandidates<T extends { name: string }>(
  query: string,
  candidates: T[]
): { candidate: T; score: number }[] {
  return candidates
    .map((candidate) => ({ candidate, score: scoreCandidate(query, candidate.name) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.candidate.name.length - b.candidate.name.length)
}
