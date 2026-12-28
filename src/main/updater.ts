import { APP_VERSION, type UpdateInfo } from '../shared/protocol'

export const LATEST_RELEASE_API = 'https://api.github.com/repos/leoashie/top-control/releases/latest'

function parseSemver(version: string): [number, number, number] {
  const clean = version.trim().replace(/^v/i, '').split('-')[0] ?? ''
  const parts = clean.split('.').map((p) => Number.parseInt(p, 10))
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0
  ]
}

export function isNewerVersion(current: string, candidate: string): boolean {
  const a = parseSemver(current)
  const b = parseSemver(candidate)
  for (let i = 0; i < 3; i += 1) {
    if (b[i] > a[i]) return true
    if (b[i] < a[i]) return false
  }
  return false
}

export async function checkForUpdates(
  currentVersion = APP_VERSION,
  fetchImpl: typeof fetch = fetch
): Promise<UpdateInfo> {
  const checkedAt = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  try {
    const response = await fetchImpl(LATEST_RELEASE_API, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'TopControl/' + currentVersion
      },
      signal: controller.signal
    })
    if (!response.ok) {
      return {
        currentVersion,
        updateAvailable: false,
        checkedAt,
        error: 'Update check returned HTTP ' + response.status
      }
    }
    const data = (await response.json()) as {
      tag_name?: string
      html_url?: string
      assets?: { name?: string; browser_download_url?: string }[]
    }
    const latestVersion = (data.tag_name ?? '').replace(/^v/i, '').trim()
    const exeAsset = data.assets?.find((a) => /\.exe$/i.test(a.name ?? ''))
    const updateAvailable = Boolean(latestVersion && isNewerVersion(currentVersion, latestVersion))
    return {
      currentVersion,
      latestVersion: latestVersion || undefined,
      updateAvailable,
      downloadUrl: exeAsset?.browser_download_url || data.html_url || undefined,
      releaseUrl: data.html_url || undefined,
      checkedAt
    }
  } catch (error) {
    return {
      currentVersion,
      updateAvailable: false,
      checkedAt,
      error: error instanceof Error ? error.message : 'Offline'
    }
  } finally {
    clearTimeout(timer)
  }
}
