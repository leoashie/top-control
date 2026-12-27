import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { resolvePhoneRoot } from './paths'
import { createRuntime } from './runtime'

async function main(): Promise<void> {
  const phoneRoot = resolvePhoneRoot({
    packaged: false,
    mainDir: process.cwd()
  })
  const shelfDir = join(process.cwd(), '.notchremote-shelf')
  await mkdir(shelfDir, { recursive: true })
  const runtime = await createRuntime({
    phoneRoot,
    shelfDir,
    userDataDir: join(process.cwd(), '.topcontrol-data'),
    port: Number(process.env.NOTCH_PORT ?? 47821)
  })
  const state = await runtime.getState()
  console.log(`Top Control headless server on port ${runtime.port}`)
  console.log(`PIN ${state.pin}`)
  for (const url of state.urls) {
    console.log(url)
  }
}

void main()
