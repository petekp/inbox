import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { RowPress } from '../core/domain/presses'
import { removeGoal } from '../core/domain/status-goal-ops'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { NO_HOLDS } from '../core/view/timing'
import { fakeHost } from './session-fake-host'
import { after } from './status-helpers'

const ERRORS = 'Import errors name the bad row'
const GUIDE = 'Import guide matches the new flow'
const SUGGESTING = [
  `SUGGEST: ${ERRORS} | Three files failed today | Add the row number; Test a bad file`,
  `SUGGEST: ${GUIDE} | The guide shows the old button | Update the steps; Replace the picture`,
].join('\n')

const start = (text: string): RowPress => ({ action: 'start-goal', id: 'goal', text })
const UNDO: RowPress = { action: 'undo', id: 'goal' }

async function busyAgent() {
  let clock = 1_000_000
  const { host: scripted, delivered } = fakeHost(async () => null)
  const host = { ...scripted, now: () => clock }
  const running = after(null, 'NEW: working | Import | begun\nGOAL: Import | working One; queued Two', 20)
  if (running === null) throw new Error('no status')
  const overview = after(removeGoal(running, 30), SUGGESTING, 40)
  await host.update(s => ({ ...s, ledger: { ...s.ledger, overview } }))
  const pressed = async (p: RowPress) => {
    clock += 10
    await press(host, p, false, NO_HOLDS)
    const s = await host.read()
    return s.ledger.overview?.goal?.text ?? null
  }
  const settle = async () => {
    clock += host.settleWindowMs
    await wakeAfterSettle(host)
  }
  return { host, pressed, settle, delivered }
}

test('while the message of an earlier Undo waits for a busy agent, Undo of another goal just started still takes it off, and nothing more is sent', async () => {
  const { host, pressed, settle, delivered } = await busyAgent()
  await pressed(start(ERRORS))
  await settle()
  expect(await pressed(UNDO)).toBeNull()
  expect(await pressed(start(GUIDE))).toBe(GUIDE)

  expect(await pressed(UNDO)).toBeNull()
  await settle()

  expect(delivered).toHaveLength(2)
  expect(delivered[1]).toContain(ERRORS)
  expect((await host.read()).lastActions.goal?.action).toBe('undo')
})

test('while the message of an earlier Start this waits for a busy agent, another goal can start', async () => {
  const { pressed, settle, delivered } = await busyAgent()
  await pressed(start(ERRORS))
  await settle()
  await pressed(UNDO)

  expect(await pressed(start(GUIDE))).toBe(GUIDE)
  await settle()

  expect(delivered).toHaveLength(3)
  expect(delivered[2]).toContain(GUIDE)
})

test('a second press of Start this or of its Undo sends nothing more', async () => {
  const { pressed, settle, delivered } = await busyAgent()
  await pressed(start(ERRORS))
  await pressed(start(ERRORS))
  await settle()
  await pressed(start(ERRORS))
  expect(delivered).toHaveLength(1)

  await pressed(UNDO)
  expect(await pressed(UNDO)).toBeNull()

  expect(delivered).toHaveLength(2)
})
