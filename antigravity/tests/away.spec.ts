import { afterEach, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'

import { AWAY_SYSTEM } from '../../core/domain/away-sentences'
import { AWAY_CHECK_MS } from '../../node-host/away-watch'
import { AWAY_ANSWER, AWAY_TEXT, leftWithWork } from '../../tests/away-helpers'
import { agyStore } from '../src/state'
import { runUpdates, tellAway } from '../src/update'
import { CONV_A, CONV_META, makeDesktopServer, NOW } from './desktop-world'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

test('the server starts the away call once four hours pass, and not again while that one starts', async () => {
  const started: string[] = []
  const app = await makeDesktopServer(folders, { startUpdate: (id, mode) => started.push(`${id} ${mode}`) })
  const leftFor = 5 * 60_000
  await agyStore.updateState(app.dir, CONV_A, s => leftWithWork(s, NOW + leftFor))
  await app.tool('inbox_view', {}, { [CONV_META]: CONV_A })
  await app.repeat(AWAY_CHECK_MS)
  expect(started).toEqual([])

  app.advance(leftFor)
  await app.repeat(AWAY_CHECK_MS)
  await app.repeat(AWAY_CHECK_MS)
  expect(started).toEqual([`${CONV_A} away`])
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

test('the away call does not repeat a ledger call that failed', async () => {
  const app = await makeDesktopServer(folders)
  await app.server.end()
  await agyStore.updateState(app.dir, CONV_A, s => {
    const left = leftWithWork(s, NOW)

    return {
      ...left,
      presence: { ...left.presence, ledgerState: 'failed' as const, failedAttempts: 1, hasDroppedReply: true },
    }
  })
  const systems: string[] = []
  const ask = async (_prompt: string, system: string) => {
    systems.push(system)
    return AWAY_ANSWER
  }
  await tellAway(app.dir, CONV_A, ask, () => NOW)
  expect(systems).toEqual([AWAY_SYSTEM])
  expect((await agyStore.readState(app.dir, CONV_A)).presence.ledgerState).toBe('failed')
})
