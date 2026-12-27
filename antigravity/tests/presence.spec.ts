import { afterEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { lockWatcher, lockedConversations, openConversations } from '../src/presence'

const CLI = '/home/person/.gemini/antigravity-cli'
const OLD = '11111111-1111-4111-8111-111111111111'
const NEW = '22222222-2222-4222-8222-222222222222'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

const lsofAfterClear = [
  'p4242',
  'f4',
  `n${CLI}/conversations/${NEW}.db`,
  'f60',
  `n${CLI}/presence`,
  'f61',
  `n${CLI}/presence/${NEW}.lock`,
  'f82',
  `n${CLI}/conversations/${OLD}.db`,
].join('\n')

test('reads the conversation whose presence lock agy holds, from lsof, and not the one /clear closed', async () => {
  const run = async (args: string[]) => {
    expect(args).toEqual(['/usr/sbin/lsof', '-n', '-P', '-p', '4242', '-F', 'n'])
    return { code: 0, stdout: lsofAfterClear, stderr: '' }
  }

  const open = await openConversations({ run, pid: 4242, cliDir: CLI, procDir: '/no-proc', lsof: '/usr/sbin/lsof' })

  expect(open).toEqual([NEW])
})

test('reads the open presence locks from /proc where it exists', async () => {
  const proc = await mkdtemp(join(tmpdir(), 'agy-proc-'))
  folders.push(proc)
  const fd = join(proc, '7', 'fd')
  await mkdir(fd, { recursive: true })
  await symlink(`${CLI}/presence/${OLD}.lock`, join(fd, '61'))
  await symlink('/dev/null', join(fd, '0'))
  const run = async () => ({ code: 1, stdout: '', stderr: 'lsof must not run' })

  expect(await openConversations({ run, pid: 7, cliDir: CLI, procDir: proc })).toEqual([OLD])
})

test('a partial scan cannot prove that agy holds only the original conversation', async () => {
  const proc = await mkdtemp(join(tmpdir(), 'agy-proc-'))
  folders.push(proc)
  const fd = join(proc, '7', 'fd')
  await mkdir(fd, { recursive: true })
  await symlink(`${CLI}/presence/${OLD}.lock`, join(fd, '1'))
  await writeFile(join(fd, '2'), 'unreadable as a link')
  const run = async () => ({ code: 1, stdout: '', stderr: 'unexpected fallback' })
  expect(await openConversations({ run, pid: 7, cliDir: CLI, procDir: proc })).toBeNull()
})

test('gives null when the open files cannot be read, so delivery falls back to the terminal status', async () => {
  const run = async () => ({ code: 1, stdout: '', stderr: '' })

  expect(await openConversations({ run, pid: 99, cliDir: CLI, procDir: '/no-proc' })).toBeNull()
})

test('counts only lock files directly in the presence folder of the agy data folder it is given', () => {
  const paths = [
    `${CLI}/presence/${OLD}.lock`,
    `/elsewhere/antigravity-cli/presence/${NEW}.lock`,
    `${CLI}/presence/nested/${NEW}.lock`,
    `${CLI}/presence/${NEW}.db`,
  ]

  expect(lockedConversations(paths, [CLI])).toEqual([OLD])
})

test('reports each lock agy creates in the presence folder by its conversation id, and not one it removes', async () => {
  const cli = await mkdtemp(join(tmpdir(), 'agy-cli-'))
  folders.push(cli)
  await mkdir(join(cli, 'presence'))
  const seen: string[] = []
  const waiting = new Map<string, () => void>()
  const stop = lockWatcher(cli).subscribe(id => {
    if (id === null) throw new Error('lock watch interrupted')
    seen.push(id)
    waiting.get(id)?.()
  })
  const reported = (id: string) => new Promise<void>(resolve => waiting.set(id, resolve))
  await new Promise(resolve => setTimeout(resolve, 250))

  const old = reported(OLD)
  await writeFile(join(cli, 'presence', `${OLD}.lock`), '')
  await old
  await rm(join(cli, 'presence', `${OLD}.lock`))
  const next = reported(NEW)
  await writeFile(join(cli, 'presence', `${NEW}.lock`), '')
  await next

  expect(seen).toEqual([OLD, NEW])
  stop?.()
})

test('watches nothing, and says so, when the presence folder does not exist', () => {
  expect(lockWatcher('/no/such/agy').subscribe(() => undefined)).toBeNull()
})
