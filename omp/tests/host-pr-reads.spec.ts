import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { AWAY_MS } from '../../core/domain/presence'
import { BLOCKED_PR, FIX_REF } from '../../tests/session-helpers'
import { createInbox } from '../src/host'
import { updateState } from '../src/state'
import { call, deps, endWorld, isPending, makeCtx, pi, prompt, settle, startWorld, w } from './host-harness'

setDefaultTimeout(60_000)
beforeEach(startWorld)
afterEach(endWorld)

test('a panel left open on the Status stops reading an open PR after 4 hours with nothing typed or pressed, and reads again once the person is back', async () => {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await updateState(w.dir, 's1', s => ({
    ...s,
    ledger: { ...s.ledger, prs: [FIX_REF] },
    prViews: { ...s.prViews, views: { [FIX_REF]: BLOCKED_PR } },
  }))
  const readsAfter = async (ms: number) => {
    w.clock += ms
    const before = w.execCalls.length
    inbox.fetchPrsWhenDue(makeCtx(), 'overview')
    await settle()
    return w.execCalls.slice(before).filter(c => c.args[1] === 'graphql').length
  }
  const type = (text: string) => call('input', { type: 'input', text, source: 'interactive' })

  await type('what is left?')
  expect(await readsAfter(130_000)).toBe(1)
  expect(await readsAfter(130_000)).toBe(1)
  expect(await readsAfter(AWAY_MS)).toBe(0)
  await type('is it in?')
  expect(await readsAfter(1_000)).toBe(1)
})

test('while Herdr shows the Status of an omp session, an open PR is read also after 4 hours with nothing typed or pressed', async () => {
  const appHome = join(w.dir, 'herdr-app')
  const target = { kind: 'terminal', terminal: 't1', appHome, hc: ['hc'], herdrApp: ['herdr-app'] } as const
  createInbox(pi(), { ...deps(), herdrTarget: target })
  await call('session_start', { type: 'session_start' })
  while (isPending(() => existsSync(join(appHome, 'inbox/sessions/s1.json')))) await Bun.sleep(10)
  await prompt('Add a greeting CLI')
  await updateState(w.dir, 's1', s => ({
    ...s,
    ledger: { ...s.ledger, prs: [FIX_REF] },
    prViews: { ...s.prViews, views: { [FIX_REF]: BLOCKED_PR } },
  }))
  await settle()
  w.clock += 2 * AWAY_MS
  const before = w.execCalls.length
  const folder = join(appHome, 'inbox/presses/s1')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'r1.json'), JSON.stringify({ format: 1, id: 'r1', statusShown: { at: w.clock } }))
  while (isPending(() => readdirSync(folder).length === 0)) await Bun.sleep(10)
  await settle()

  expect(w.execCalls.slice(before).filter(c => c.args[1] === 'graphql')).toHaveLength(1)
})
