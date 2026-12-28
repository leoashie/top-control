import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { URL } from 'node:url'
import Busboy from 'busboy'
import { readFile } from 'node:fs/promises'
import { APP_VERSION, MAX_UPLOAD_BYTES, type BrowseFolder, type UpdateInfo } from '../../shared/protocol'
import type { ClipboardHistory } from '../clipboard/history'
import {
  isBrowseFolder,
  listRecentFiles,
  resolveBrowseFile,
  saveDownload,
  type FolderMap
} from '../files/browse'
import type { PairingService } from './pairing'
import { sanitizeFilename, type FileShelf } from './shelf'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json'
}

export interface HttpContext {
  pairing: PairingService
  shelf: FileShelf
  clipboard: ClipboardHistory
  phoneRoot: string
  onShelfChanged: () => void
  onClipboardChanged: () => void
  captureScreenshot: () => Promise<Buffer>
  folders: FolderMap
  openPath: (filePath: string) => Promise<void>
  tasks: {
    list: () => unknown
    run: (text: string) => Promise<unknown>
    stop: () => void
  }
  ai: {
    publicView: () => unknown
    save: (next: { endpoint?: string; apiKey?: string; model?: string }) => Promise<unknown>
  }
  getStatus?: () => Record<string, unknown>
  checkUpdate?: () => Promise<UpdateInfo>
}

function clientKey(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? 'unknown'
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(data)
  })
  res.end(data)
}

function readBody(req: IncomingMessage, limit = 1_000_000): Promise<Buffer> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('Body too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolveBody(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function getBearer(req: IncomingMessage, url: URL): string | null {
  const header = req.headers.authorization
  if (header?.startsWith('Bearer ')) {
    return header.slice(7).trim()
  }
  return url.searchParams.get('session')
}

function requireSession(ctx: HttpContext, req: IncomingMessage, url: URL, res: ServerResponse): string | null {
  const session = getBearer(req, url)
  if (!ctx.pairing.validateSession(session)) {
    sendJson(res, 401, { error: 'Pairing required' })
    return null
  }
  return session
}

function safeJoin(root: string, requestPath: string): string | null {
  const decoded = decodeURIComponent(requestPath.split('?')[0] ?? '/')
  const relative = decoded === '/' ? '/index.html' : decoded
  const resolvedRoot = resolve(root)
  const resolved = resolve(resolvedRoot, `.${normalize(relative)}`)
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + sep)) {
    return null
  }
  return resolved
}

function serveStatic(phoneRoot: string, urlPath: string, res: ServerResponse): void {
  const filePath = safeJoin(phoneRoot, urlPath)
  if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) {
    const fallback = join(phoneRoot, 'index.html')
    if (existsSync(fallback) && !extname(urlPath)) {
      res.writeHead(200, { 'content-type': MIME['.html'] })
      createReadStream(fallback).pipe(res)
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }
  const type = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
  res.writeHead(200, { 'content-type': type })
  createReadStream(filePath).pipe(res)
}

async function handleUpload(ctx: HttpContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const contentType = req.headers['content-type'] ?? ''
  if (!contentType.includes('multipart/form-data')) {
    sendJson(res, 400, { error: 'Expected multipart upload' })
    return
  }

  await new Promise<void>((resolveUpload, reject) => {
    const busboy = Busboy({
      headers: req.headers,
      limits: { files: 8, fileSize: MAX_UPLOAD_BYTES }
    })
    const pending: Promise<unknown>[] = []
    let failed: { status: number; error: string } | null = null

    busboy.on('file', (_field, file, info) => {
      const chunks: Buffer[] = []
      let size = 0
      file.on('data', (chunk: Buffer) => {
        size += chunk.length
        chunks.push(chunk)
      })
      file.on('limit', () => {
        failed = { status: 413, error: 'File too large' }
        file.resume()
      })
      file.on('end', () => {
        if (failed) {
          return
        }
        const name = sanitizeFilename(info.filename || 'upload.bin')
        pending.push(ctx.shelf.addBuffer(name, Buffer.concat(chunks), 'phone', info.mimeType))
      })
    })

    busboy.on('error', reject)
    busboy.on('finish', () => {
      Promise.all(pending)
        .then(() => {
          if (failed) {
            sendJson(res, failed.status, { error: failed.error })
          } else {
            ctx.onShelfChanged()
            sendJson(res, 200, { items: ctx.shelf.list() })
          }
          resolveUpload()
        })
        .catch(reject)
    })

    req.pipe(busboy)
  })
}

async function handleDownloadUpload(ctx: HttpContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const contentType = req.headers['content-type'] ?? ''
  if (!contentType.includes('multipart/form-data')) {
    sendJson(res, 400, { error: 'Expected multipart upload' })
    return
  }

  await new Promise<void>((resolveUpload, reject) => {
    const busboy = Busboy({
      headers: req.headers,
      limits: { files: 1, fileSize: MAX_UPLOAD_BYTES }
    })
    let saved: Promise<unknown> | null = null
    let failed: { status: number; error: string } | null = null

    busboy.on('file', (_field, file, info) => {
      const chunks: Buffer[] = []
      file.on('data', (chunk: Buffer) => {
        chunks.push(chunk)
      })
      file.on('limit', () => {
        failed = { status: 413, error: 'File too large' }
        file.resume()
      })
      file.on('end', () => {
        if (failed) {
          return
        }
        saved = saveDownload(ctx.folders, info.filename || 'upload.bin', Buffer.concat(chunks))
      })
    })

    busboy.on('error', reject)
    busboy.on('finish', () => {
      Promise.resolve(saved)
        .then((file) => {
          if (failed) {
            sendJson(res, failed.status, { error: failed.error })
          } else if (!file) {
            sendJson(res, 400, { error: 'No file uploaded' })
          } else {
            sendJson(res, 200, { file })
          }
          resolveUpload()
        })
        .catch(reject)
    })

    req.pipe(busboy)
  })
}

export function createHttpServer(ctx: HttpContext): Server {
  return createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? '127.0.0.1'
      const url = new URL(req.url ?? '/', `http://${host}`)
      const method = req.method ?? 'GET'

      if (method === 'GET' && (url.pathname === '/api/health' || url.pathname === '/api/status')) {
        sendJson(res, 200, {
          ok: true,
          name: 'Top Control',
          version: APP_VERSION,
          ...(ctx.getStatus ? ctx.getStatus() : {})
        })
        return
      }

      if (
        (method === 'GET' || method === 'HEAD') &&
        (url.pathname === '/favicon.ico' ||
          url.pathname === '/favicon.png' ||
          url.pathname === '/apple-touch-icon.png' ||
          url.pathname === '/icon-192.png' ||
          url.pathname === '/icon-512.png' ||
          url.pathname === '/logo.png' ||
          url.pathname === '/manifest.json')
      ) {
        serveStatic(ctx.phoneRoot, url.pathname, res)
        return
      }

      if (method === 'POST' && url.pathname === '/api/pair') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}') as {
          pin?: string
          deviceName?: string
        }
        const result = ctx.pairing.pair(String(body.pin ?? ''), String(body.deviceName ?? 'Phone'), clientKey(req))
        if (!result.ok) {
          sendJson(res, 401, { error: result.error })
          return
        }
        sendJson(res, 200, { session: result.session, device: result.device })
        return
      }

      if (method === 'GET' && url.pathname === '/api/session') {
        const session = getBearer(req, url)
        const record = ctx.pairing.validateSession(session)
        if (!record) {
          sendJson(res, 401, { error: 'Pairing required' })
          return
        }
        sendJson(res, 200, { device: record.device })
        return
      }

      if (url.pathname.startsWith('/api/')) {
        if (!requireSession(ctx, req, url, res)) {
          return
        }
      }

      if (method === 'GET' && url.pathname === '/api/shelf') {
        sendJson(res, 200, { items: ctx.shelf.list() })
        return
      }

      if (method === 'POST' && url.pathname === '/api/shelf/upload') {
        await handleUpload(ctx, req, res)
        return
      }

      const download = url.pathname.match(/^\/api\/shelf\/([^/]+)$/)
      if (method === 'GET' && download) {
        const file = await ctx.shelf.read(download[1] ?? '')
        if (!file) {
          sendJson(res, 404, { error: 'File not found' })
          return
        }
        res.writeHead(200, {
          'content-type': file.item.mime,
          'content-length': file.data.length,
          'content-disposition': `attachment; filename="${file.item.name.replace(/"/g, '')}"`
        })
        res.end(file.data)
        return
      }

      if (method === 'POST' && url.pathname === '/api/screenshot') {
        const png = await ctx.captureScreenshot()
        const item = await ctx.shelf.addBuffer(`screenshot-${Date.now()}.png`, png, 'pc', 'image/png')
        ctx.onShelfChanged()
        sendJson(res, 200, { id: item.id, name: item.name, url: `/api/screenshot/${item.id}` })
        return
      }

      const screenshot = url.pathname.match(/^\/api\/screenshot\/([^/]+)$/)
      if (method === 'GET' && screenshot) {
        const file = await ctx.shelf.read(screenshot[1] ?? '')
        if (!file) {
          sendJson(res, 404, { error: 'Screenshot not found' })
          return
        }
        res.writeHead(200, {
          'content-type': 'image/png',
          'content-length': file.data.length,
          'cache-control': 'no-store'
        })
        res.end(file.data)
        return
      }

      if (method === 'GET' && url.pathname === '/api/tasks') {
        sendJson(res, 200, { events: ctx.tasks.list() })
        return
      }

      if (method === 'POST' && url.pathname === '/api/tasks') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}') as { text?: string }
        const events = await ctx.tasks.run(String(body.text ?? ''))
        sendJson(res, 200, { events })
        return
      }

      if (method === 'POST' && url.pathname === '/api/tasks/stop') {
        ctx.tasks.stop()
        sendJson(res, 200, { events: ctx.tasks.list() })
        return
      }

      if (method === 'GET' && url.pathname === '/api/update') {
        if (ctx.checkUpdate) {
          sendJson(res, 200, await ctx.checkUpdate())
        } else {
          sendJson(res, 200, { currentVersion: APP_VERSION, updateAvailable: false })
        }
        return
      }

      if (method === 'GET' && url.pathname === '/api/ai') {
        sendJson(res, 200, ctx.ai.publicView())
        return
      }

      if (method === 'POST' && url.pathname === '/api/ai') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}') as {
          endpoint?: string
          apiKey?: string
          model?: string
        }
        sendJson(res, 200, await ctx.ai.save(body))
        return
      }

      if (method === 'POST' && url.pathname === '/api/files/upload') {
        await handleDownloadUpload(ctx, req, res)
        return
      }

      if (method === 'GET' && url.pathname === '/api/files') {
        const folder = String(url.searchParams.get('folder') ?? 'downloads')
        if (!isBrowseFolder(folder)) {
          sendJson(res, 400, { error: 'Unknown folder' })
          return
        }
        sendJson(res, 200, { files: await listRecentFiles(ctx.folders, folder) })
        return
      }

      if (method === 'GET' && url.pathname === '/api/files/download') {
        const folder = String(url.searchParams.get('folder') ?? '')
        const name = String(url.searchParams.get('name') ?? '')
        if (!isBrowseFolder(folder)) {
          sendJson(res, 400, { error: 'Unknown folder' })
          return
        }
        const filePath = resolveBrowseFile(ctx.folders, folder, name)
        if (!filePath) {
          sendJson(res, 400, { error: 'Invalid file' })
          return
        }
        try {
          const data = await readFile(filePath)
          res.writeHead(200, {
            'content-type': 'application/octet-stream',
            'content-length': data.length,
            'content-disposition': `attachment; filename="${sanitizeFilename(name).replace(/"/g, '')}"`
          })
          res.end(data)
        } catch {
          sendJson(res, 404, { error: 'File not found' })
        }
        return
      }

      if (method === 'POST' && url.pathname === '/api/files/open') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}') as {
          folder?: string
          name?: string
        }
        const folder = String(body.folder ?? '')
        if (!isBrowseFolder(folder)) {
          sendJson(res, 400, { error: 'Unknown folder' })
          return
        }
        const filePath = resolveBrowseFile(ctx.folders, folder as BrowseFolder, String(body.name ?? ''))
        if (!filePath) {
          sendJson(res, 400, { error: 'Invalid file' })
          return
        }
        await ctx.openPath(filePath)
        sendJson(res, 200, { ok: true })
        return
      }

      if (method === 'GET' && url.pathname === '/api/clipboard') {
        ctx.clipboard.captureFromSystem()
        sendJson(res, 200, { text: ctx.clipboard.current(), history: ctx.clipboard.list() })
        return
      }

      if (method === 'POST' && url.pathname === '/api/clipboard') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}') as { text?: string }
        ctx.clipboard.push(String(body.text ?? ''), true)
        ctx.onClipboardChanged()
        sendJson(res, 200, { text: ctx.clipboard.current(), history: ctx.clipboard.list() })
        return
      }

      if (method === 'GET' || method === 'HEAD') {
        serveStatic(ctx.phoneRoot, url.pathname, res)
        return
      }

      sendJson(res, 405, { error: 'Method not allowed' })
    } catch (error) {
      const status = typeof error === 'object' && error && 'status' in error ? Number(error.status) || 500 : 500
      sendJson(res, status, { error: error instanceof Error ? error.message : 'Server error' })
    }
  })
}
