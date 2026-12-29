import { afterEach, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'

import { AWAY_SYSTEM } from '../../core/domain/away-sentences'
import { AWAY_CHECK_MS } from '../../node-host/away-watch'
import { AWAY_ANSWER, AWAY_TEXT, leftWithWork } from '../../tests/away-helpers'
import { agyStore } from '../src/state'
import { runUpdates } from '../src/update'
import { CONV_A, CONV_META, makeDesktopServer, NOW } from './desktop-world'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

test('the server starts an update once four hours pass, which writes what changed once', async () => {
  const started: string[] = []
  const app = await makeDesktopServer(folders, { startUpdate: id => started.push(id) })
  const leftFor = 5 * 60_000
  await agyStore.updateState(app.dir, CONV_A, s => leftWithWork(s, NOW + leftFor))
  await app.tool('inbox_view', {}, { [CONV_META]: CONV_A })
  await app.repeat(AWAY_CHECK_MS)
  expect(started).toEqual([])

  app.advance(leftFor)
  await app.repeat(AWAY_CHECK_MS)
  await app.repeat(AWAY_CHECK_MS)
  expect(started).toEqual([CONV_A])
  await app.server.end()
})

test('the update writes what changed, and later ones ask nothing', async () => {
  const app = await makeDesktopServer(folders)
  await app.server.end()
  await agyStore.updateState(app.dir, CONV_A, s => leftWithWork(s, NOW))
  const systems: string[] = []
  const update = () =>
    runUpdates(
      app.dir,
      CONV_A,
      async (_prompt, system) => {
        systems.push(system)
        return AWAY_ANSWER
      },
      () => NOW,
    )
  await update()
  await update()

  const { presence } = await agyStore.readState(app.dir, CONV_A)
  expect(systems).toEqual([AWAY_SYSTEM])
  expect(presence.awayNote?.answer?.sentences.map(x => x.text)).toEqual([AWAY_TEXT])
})
