import { afterEach, beforeEach } from 'bun:test'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { startedAfresh } from './agents'
import { takenFiles } from './gpui-stand-in'

let appHome = ''
export let ran: string[] = []

export function onFreshDisk() {
  beforeEach(async () => {
    startedAfresh()
    takenFiles.clear()
    ran = []
    appHome = await mkdtemp(join(tmpdir(), 'inbox-typed-'))
  })
  afterEach(() => rm(appHome, { recursive: true }))
}

function absent(error: unknown) {
  if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
  throw error
}

export const textAt = (path: string) => readFile(path, 'utf8').catch(absent)
const running = new Set<Promise<string | null>>()
const readTextFile = (path: string) => {
  const read = textAt(path)
  running.add(read)
  return read.finally(() => running.delete(read))
}

export async function readsEnded(settle: () => Promise<unknown>) {
  while (running.size > 0) {
    await Promise.all(running)
    await settle()
  }
}

export const calls = {
  appHome: () => appHome,
  home: () => '/home',
  readTextFile,
  writeTextFile: async (path: string, text: string, expected: string | null) => {
    if ((await textAt(path)) !== expected) throw new Error('the file changed')
    await writeFile(path, text)
    return null
  },
  exec: async (command: string, args: string[]) => {
    ran.push([command, ...args].join(' '))
    const child = Bun.spawn([command, ...args], { stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    return { code: await child.exited, stdout, stderr }
  },
  hc: async () => ({ code: 0, stdout: '', stderr: '' }),
}

export const folder = () => join(appHome, 'inbox', 'drafts')
export const filesKept = async () => (await readdir(folder()).catch(absent)) ?? []

export async function until(isSo: () => Promise<boolean> | boolean) {
  for (let tries = 0; !(await isSo()); tries += 1) {
    if (tries === 400) throw new Error('it never came')
    await Bun.sleep(5)
  }
}
