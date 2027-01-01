import { afterEach, expect, test } from 'bun:test'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { withLock } from '../../node-host/lock'
import { statePath } from '../../node-host/session-files'
import { agyStore } from '../src/state'
import { CONV_A, CONV_META, makeDesktopServer, ROOT_META } from './desktop-world'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

const sessionFiles = async (dir: string) =>
  (await readdir(join(dir, 'sessions'))).filter(name => name.endsWith('.json'))

const pruneSession = (dir: string) => {
  const path = statePath(dir, CONV_A)
  return withLock(path + '.lock', () => rm(path))
}

test('a session the prune deletes stays deleted, also when the app quits', async () => {
  const s1 = await makeDesktopServer(folders)
  await s1.tool(
    'record',
    { kind: 'question', ask: 'Ship it?', context: 'Ready.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  await s1.hear(CONV_A)
  await s1.server.end()

  const s2 = await makeDesktopServer(folders, { dir: s1.dir, process: '99999-prune' })
  await pruneSession(s1.dir)
  await s2.hear(CONV_A)
  expect(await sessionFiles(s1.dir)).toEqual([])

  await s2.tool('record', { kind: 'question', ask: 'Ship it?' }, { [ROOT_META]: CONV_A, [CONV_META]: CONV_A })
  await s2.tool('inbox_view', {}, { [CONV_META]: CONV_A })
  await s2.hear(CONV_A)
  await pruneSession(s1.dir)
  await s2.server.end()
  expect(await sessionFiles(s1.dir)).toEqual([])
})

test('the desktop watcher cannot recreate a session removed while it waits for the state lock', async () => {
  const s = await makeDesktopServer(folders)
  const path = statePath(s.dir, CONV_A)
  await agyStore.updateState(s.dir, CONV_A, x => ({ ...x, root: '/repo' }))
  await withLock(path + '.lock', async () => {
    await s.hear(CONV_A)
    await rm(path)
  })
  await s.server.end()
  expect(await sessionFiles(s.dir)).toEqual([])
})
