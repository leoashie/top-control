import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MockNativeController } from '../src/main/native/mock'
import { FileShelf } from '../src/main/server/shelf'
import { chooseCandidate } from '../src/main/tasks/launcher'
import { scoreCandidate } from '../src/main/tasks/match'
import { parseBuiltinCommand, runBuiltinCommand, type TaskHost } from '../src/main/tasks/runner'
import type { LaunchCandidate } from '../src/main/tasks/match'

const catalog: LaunchCandidate[] = [
  { name: 'dolphin-anty-win-x64-latest.exe', path: 'C:\\Users\\hp\\Downloads\\dolphin-anty-win-x64-latest.exe', kind: 'downloads' },
  { name: 'Dolphin Anty', path: 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Dolphin Anty.lnk', kind: 'shortcut' },
  { name: 'Google Chrome', path: 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Google Chrome.lnk', kind: 'shortcut' },
  { name: 'Pinterest', path: 'Pinterest_123!App', kind: 'store' }
]

async function makeHost(options: { platform?: NodeJS.Platform; discover?: LaunchCandidate[]; exec?: TaskHost['exec'] } = {}) {
  const native = new MockNativeController()
  const shelf = new FileShelf(await mkdtemp(join(tmpdir(), 'v042-shelf-')))
  await shelf.init()
  const folders = {
    downloads: await mkdtemp(join(tmpdir(), 'v042-downloads-')),
    desktop: await mkdtemp(join(tmpdir(), 'v042-desktop-')),
    documents: await mkdtemp(join(tmpdir(), 'v042-documents-'))
  }
  let clip = ''
  const commands: string[] = []
  const host: TaskHost = {
    platform: options.platform ?? 'win32',
    native,
    shelf,
    captureScreenshot: () => native.screenshot(),
    tunnelUrl: () => null,
    clipboardCurrent: () => clip,
    clipboardPush: (text) => {
      clip = text
    },
    folders,
    discover: async () => options.discover ?? catalog,
    exec:
      options.exec ??
      (async (command) => {
        commands.push(command)
        return { stdout: '', stderr: '', code: 0 }
      })
  }
  return { host, native, commands, folders }
}

describe('fuzzy app matching', () => {
  it('matches the dolphin anty phrase to the installer and the Start Menu shortcut', () => {
    const query = 'the official dolphin anty detect browser'
    expect(scoreCandidate(query, 'dolphin-anty-win-x64-latest.exe')).toBeGreaterThanOrEqual(65)
    expect(scoreCandidate(query, 'Dolphin Anty.lnk')).toBeGreaterThanOrEqual(65)
    const chosen = chooseCandidate(query, catalog)
    expect(chosen.best?.name).toBe('Dolphin Anty')
    expect(chosen.best?.kind).toBe('shortcut')
  })

  it('finds the Downloads installer when Dolphin Anty is not installed', () => {
    const chosen = chooseCandidate('open dolphin anty'.replace(/^open /, ''), catalog.filter((item) => item.kind === 'downloads'))
    expect(chosen.best?.name).toBe('dolphin-anty-win-x64-latest.exe')
  })
})

describe('honest open results', () => {
  it('reports the installed Dolphin Anty shortcut that actually opened', async () => {
    const { host, commands } = await makeHost()
    const result = await runBuiltinCommand('Open the official dolphin anty detect browser', host)
    expect(result?.ok).toBe(true)
    expect(result?.text).toContain('Opened Dolphin Anty')
    expect(commands.some((command) => command.includes('Dolphin Anty.lnk'))).toBe(true)
  })

  it('says it opened the Downloads installer when that is the match', async () => {
    const { host } = await makeHost({ discover: catalog.filter((item) => item.kind === 'downloads') })
    const result = await runBuiltinCommand('open dolphin anty', host)
    expect(result?.text).toContain('Opened installer dolphin-anty-win-x64-latest.exe from Downloads')
  })

  it('does not claim success when nothing matches', async () => {
    const { host } = await makeHost()
    const result = await runBuiltinCommand('open nonexistentxyzapp', host)
    expect(result?.ok).toBe(false)
    expect(result?.text.toLowerCase()).not.toContain('opened')
    expect(result?.text).toContain('Couldn\'t find "nonexistentxyzapp"')
  })

  it('does not claim success when Start-Process fails', async () => {
    const { host } = await makeHost({
      exec: async () => ({ stdout: '', stderr: 'The system cannot find the file specified.', code: 1 })
    })
    const result = await runBuiltinCommand('open dolphin anty', host)
    expect(result?.ok).toBe(false)
    expect(result?.text.startsWith('Opened')).toBe(false)
    expect(result?.text).toContain('cannot find the file')
  })
})

describe('expanded built-in commands', () => {
  it('parses the new everyday commands', () => {
    expect(parseBuiltinCommand('find file notes')).toEqual({ name: 'find', arg: 'notes' })
    expect(parseBuiltinCommand('search files notes')).toEqual({ name: 'find', arg: 'notes' })
    expect(parseBuiltinCommand('install vlc')).toEqual({ name: 'install', arg: 'vlc' })
    expect(parseBuiltinCommand('wifi')).toEqual({ name: 'wifi', arg: '' })
    expect(parseBuiltinCommand('disk')).toEqual({ name: 'disk', arg: '' })
    expect(parseBuiltinCommand('play')).toEqual({ name: 'play', arg: '' })
    expect(parseBuiltinCommand('pause')).toEqual({ name: 'pause', arg: '' })
    expect(parseBuiltinCommand('mute')).toEqual({ name: 'mute', arg: '' })
    expect(parseBuiltinCommand('unmute')).toEqual({ name: 'unmute', arg: '' })
    expect(parseBuiltinCommand('copy hello')).toEqual({ name: 'copy', arg: 'hello' })
    expect(parseBuiltinCommand('kill notepad')).toEqual({ name: 'kill', arg: 'notepad' })
    expect(parseBuiltinCommand('run Get-Date')).toEqual({ name: 'run', arg: 'Get-Date' })
    expect(parseBuiltinCommand('show desktop')).toEqual({ name: 'minimize all', arg: '' })
  })

  it('finds files, lists apps, and runs media and clipboard commands', async () => {
    const { host, native, folders } = await makeHost()
    await writeFile(join(folders.downloads, 'quarterly-notes.txt'), 'hello')
    const found = await runBuiltinCommand('find file quarterly', host)
    expect(found?.text).toContain('quarterly-notes.txt')

    const apps = await runBuiltinCommand('list apps', host)
    expect(apps?.text).toContain('Dolphin Anty')

    await runBuiltinCommand('play', host)
    await runBuiltinCommand('pause', host)
    await runBuiltinCommand('mute', host)
    await runBuiltinCommand('unmute', host)
    const media = native.getEvents().filter((event) => event.kind === 'media' || event.kind === 'volume.mute')
    expect(media.length).toBeGreaterThanOrEqual(3)

    await runBuiltinCommand('copy hello pc', host)
    expect((await runBuiltinCommand('clipboard', host))?.text).toBe('hello pc')
  })

  it('reports wifi, disk, kill, and failed shell honestly', async () => {
    const { host } = await makeHost({
      exec: async (command) => {
        if (command.includes('netsh wlan')) {
          return { stdout: '    State : connected\n    SSID : HomeNet\n    Signal : 82%\n', stderr: '', code: 0 }
        }
        if (command.includes('Get-PSDrive')) {
          return { stdout: 'Name FreeGB\nC    120.5', stderr: '', code: 0 }
        }
        if (command.includes('Stop-Process')) {
          return { stdout: 'KILLED notepad', stderr: '', code: 0 }
        }
        if (command.includes('winget install')) {
          return { stdout: 'Successfully installed', stderr: '', code: 0 }
        }
        if (command.includes('winget search')) {
          return { stdout: 'VLC media player VideoLAN.VLC', stderr: '', code: 0 }
        }
        if (command.includes('exit 9')) {
          return { stdout: '', stderr: 'boom', code: 9 }
        }
        return { stdout: '', stderr: '', code: 0 }
      }
    })
    expect((await runBuiltinCommand('wifi', host))?.text).toContain('HomeNet')
    expect((await runBuiltinCommand('disk', host))?.text).toContain('120.5')
    expect((await runBuiltinCommand('kill notepad', host))?.text).toContain('Stopped notepad')
    expect((await runBuiltinCommand('install vlc', host))?.text).toContain('Installed vlc')
    const failed = await runBuiltinCommand('run exit 9', host)
    expect(failed?.ok).toBe(false)
    expect(failed?.text).toContain('exit 9')
    expect(failed?.text).toContain('boom')
  })
})
