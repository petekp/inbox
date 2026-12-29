import assert from 'node:assert/strict'
import { test } from 'node:test'

import { AWAY_SYSTEM } from '../../core/domain/away-sentences'
import { AWAY_MS } from '../../core/domain/presence'
import { AWAY_ANSWER, AWAY_TEXT, leftWithWork } from '../../tests/away-helpers'
import { makeServer } from '../src/server'
import { readState, updateState } from '../src/state'
import { runUpdates, tellAway } from '../src/update'
import { fakeRunner, tempDir } from './helpers'

const NOW = 1_800_000_000_000
const settled = () => new Promise(resolve => setTimeout(resolve, 50))

async function away() {
  const dir = tempDir()
  await updateState(dir, 's1', s => leftWithWork(s, NOW))
  const clock = { now: NOW - 1 }
  const started: string[] = []
  let tick = () => {}
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => clock.now,
    exec: fakeRunner(() => ({ code: 1, stdout: '', stderr: '' })).exec,
    tabHtml: '<html></html>',
    fallbackCli: async () => 'codex',
    openCatchUp: { codexHome: dir, startUpdate: (id, mode) => started.push(`${id} ${mode}`) },
    followClock: fn => (tick = fn),
  })
  const view = () =>
    handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'inbox_view', arguments: { thread: 's1' }, _meta: { thread_id: 's1' } },
    })

  return { dir, clock, started, view, tick: async () => (tick(), settled()) }
}

test('the server starts the away call once four hours pass, and not again while that one starts', async () => {
  const t = await away()
  await t.view()
  await settled()
  assert.deepEqual(t.started, [])

  t.clock.now = NOW
  await t.tick()
  await t.tick()
  assert.deepEqual(t.started, ['s1 away'])
})

test('the update writes what changed, and later ones ask nothing', async () => {
  const { dir } = await away()
  const systems: string[] = []
  const update = () =>
    runUpdates(
      dir,
      's1',
      async (_prompt, system) => {
        systems.push(system)
        return AWAY_ANSWER
      },
      () => NOW,
    )
  await update()
  await update()

  const { presence } = await readState(dir, 's1')
  assert.deepEqual(systems, [AWAY_SYSTEM])
  assert.deepEqual(
    presence.awayNote?.answer?.sentences.map(x => x.text),
    [AWAY_TEXT],
  )
  assert.equal(presence.lastHere?.at, NOW - AWAY_MS)
})

test('the away call does not repeat a ledger call that failed', async () => {
  const { dir } = await away()
  await updateState(dir, 's1', s => ({
    ...s,
    presence: { ...s.presence, ledgerState: 'failed', failedAttempts: 1, hasDroppedReply: true },
  }))
  const systems: string[] = []
  const ask = async (_prompt: string, system: string) => {
    systems.push(system)
    return AWAY_ANSWER
  }
  await tellAway(dir, 's1', ask, () => NOW)
  assert.deepEqual(systems, [AWAY_SYSTEM])
  assert.equal((await readState(dir, 's1')).presence.ledgerState, 'failed')
})
