import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { MAX_UPLOAD_BYTES, type BrowseFile, type BrowseFolder } from '../../shared/protocol'
import { sanitizeFilename } from '../server/shelf'

export interface FolderMap {
  downloads: string
  desktop: string
  documents: string
}

export function defaultFolders(): FolderMap {
  const home = homedir()
  return {
    downloads: join(home, 'Downloads'),
    desktop: join(home, 'Desktop'),
    documents: join(home, 'Documents')
  }
}

export function isBrowseFolder(value: string): value is BrowseFolder {
  return value === 'downloads' || value === 'desktop' || value === 'documents'
}

export function resolveBrowseFile(folders: FolderMap, folder: BrowseFolder, name: string): string | null {
  const safe = sanitizeFilename(name)
  if (safe !== basename(safe) || safe.includes('..')) {
    return null
  }
  const root = resolve(folders[folder])
  const target = resolve(root, safe)
  if (target !== root && !target.startsWith(root + sep)) {
    return null
  }
  return target
}

export async function listRecentFiles(folders: FolderMap, folder: BrowseFolder, limit = 30): Promise<BrowseFile[]> {
  const dir = folders[folder]
  await mkdir(dir, { recursive: true })
  const names = await readdir(dir)
  const items: BrowseFile[] = []
  for (const name of names) {
    if (name.startsWith('.')) {
      continue
    }
    try {
      const info = await stat(join(dir, name))
      if (!info.isFile()) {
        continue
      }
      items.push({
        name,
        folder,
        size: info.size,
        modifiedAt: info.mtimeMs
      })
    } catch {
      // skip unreadable entries
    }
  }
  return items.sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, limit)
}

export async function saveDownload(folders: FolderMap, name: string, data: Buffer): Promise<BrowseFile> {
  if (data.length > MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error('File too large'), { status: 413 })
  }
  await mkdir(folders.downloads, { recursive: true })
  const safe = sanitizeFilename(name)
  const target = resolveBrowseFile(folders, 'downloads', safe)
  if (!target) {
    throw new Error('Invalid filename')
  }
  await writeFile(target, data)
  const info = await stat(target)
  return {
    name: safe,
    folder: 'downloads',
    size: info.size,
    modifiedAt: info.mtimeMs
  }
}
