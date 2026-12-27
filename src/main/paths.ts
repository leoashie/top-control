import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export function appRootFrom(metaUrl: string): string {
  return dirname(fileURLToPath(metaUrl))
}

export function resolvePhoneRoot(options: {
  packaged: boolean
  resourcesPath?: string
  mainDir: string
}): string {
  if (options.packaged && options.resourcesPath) {
    return join(options.resourcesPath, 'phone')
  }
  const candidates = [
    join(options.mainDir, '../../dist/phone'),
    join(options.mainDir, '../phone'),
    join(process.cwd(), 'dist/phone')
  ]
  return candidates.find((candidate) => existsSync(join(candidate, 'index.html'))) ?? candidates[0]
}
