import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { NOTHING_ANSWERS } from '../core/domain/goal-result'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { press, startPress } from '../core/runtime/host-press'
import { withMessageArrived } from '../core/runtime/message-moves'
import { turnEnded, turnStarted } from '../core/runtime/session-turns'
import { NO_HOLDS } from '../core/view/timing'
import { lastActionKey, sessionView } from '../core/view/session-view'
import { withUnshownReplies } from '../core/view/unshown-press'
import type { GoalResult, Session } from '../types'
import { fakeHost } from './session-fake-host'

const PAGE = 'http://localhost:5173/?scene=paint'
const NO_CONNECTION = 7

const result = (fields: Partial<GoalResult> = {}): GoalResult => ({ open: PAGE, picture: null, at: 1, ...fields })

const made = (given: GoalResult, metAt: number | null = 1) => ({
  ...EMPTY_SESSION_STATUS,
  goal: {
    text: 'The postcard maker draws in paint',
    setAt: 1,
    was: null,
    metAt,
    isAwaitingMilestones: false,
    source: 'agent' as const,
    result: given,
  },
})

async function metGoal(given: GoalResult, curlCode = 0, printed = '200') {
  const t = fakeHost(async () => null)
  const asked: string[] = []
  t.host.gh.run = () => async args => {
    asked.push(args.at(-1) ?? '')
    return { exitCode: curlCode, stdout: printed, stderr: '' }
  }
  await t.host.update(s => ({ ...s, ledger: { ...s.ledger, overview: made(given) } }))
  const shown = async (s?: Session) => {
    const view = sessionView(s ?? (await t.host.read()), await t.host.now(), 0, NO_HOLDS)
    return view.statusPage.goal?.result ?? null
  }

  return { ...t, asked, shown }
}

const OPEN = { action: 'open-result', id: 'goal-result' } as const

test('Open on a page whose server runs opens that exact address, and the button then offers it again', async () => {
  const t = await metGoal(result())
  expect((await t.shown())?.key.label).toBe('Open')

  const outcome = await press(t.host, OPEN, false, NO_HOLDS)

  expect(outcome.error).toBeNull()
  expect(t.performed.map(e => (e.kind === 'open' ? e.target : e.kind))).toEqual([PAGE])
  expect(t.asked).toEqual([PAGE])
  expect((await t.shown())?.key.label).toBe('✓ Opened')
})

test('Open on a page whose server stopped opens nothing, and asks the agent to start it and open that address', async () => {
  const t = await metGoal(result(), NO_CONNECTION)

  await press(t.host, OPEN, false, NO_HOLDS)

  expect(t.performed).toEqual([])
  expect(t.delivered).toHaveLength(1)
  expect(t.delivered[0]).toContain(PAGE)
  expect((await t.shown())?.key).toMatchObject({ label: 'Starting…', isOut: true })

  await press(t.host, OPEN, false, NO_HOLDS)
  expect(t.delivered).toHaveLength(1)
})

test('a page whose proxy answers that its server stopped is started again, and one that answers with its own error opens', async () => {
  const proxied = await metGoal(result({ open: 'http://postcards.localhost:1355/' }), 0, '502')
  await press(proxied.host, OPEN, false, NO_HOLDS)
  expect(proxied.performed).toEqual([])
  expect((await proxied.shown())?.key.label).toBe('Starting…')

  const refusesHead = await metGoal(result(), 0, '405')
  await press(refusesHead.host, OPEN, false, NO_HOLDS)
  expect(refusesHead.performed).toHaveLength(1)
})

test('the button says what it does for an app that Finder shows, and names the app a link starts', async () => {
  const labels = async (given: GoalResult) => {
    const t = await metGoal(given)
    const before = (await t.shown())?.key.label
    await press(t.host, OPEN, false, NO_HOLDS)
    return [before, (await t.shown())?.key.label]
  }

  expect(await labels(result({ open: '/work/Postcards.app', isShownInFinder: true }))).toEqual([
    'Show in Finder',
    '✓ Shown in Finder',
  ])
  expect(await labels(result({ open: 'x-apple.systempreferences:com.apple.preference.security' }))).toEqual([
    'Open System Settings',
    '✓ Opened',
  ])
  expect((await labels(result({ open: 'ssh://build.example.com' })))[0]).toBe('Open ssh link')
})

test('Starting… ends with the turn that was asked, also when the person stops it', async () => {
  const t = await metGoal(result(), NO_CONNECTION)
  await press(t.host, OPEN, false, NO_HOLDS)
  const at = (await t.host.now()) + 1
  await t.host.update(s =>
    turnStarted({ ...s, presence: { ...s.presence, turnsStarted: s.presence.turnsStarted + 1 } }, at),
  )
  const { delivery } = (await t.host.read()).lastActions['goal-result'] ?? {}
  const sentId = delivery?.state === 'queued' ? delivery.id : undefined
  if (sentId === undefined) throw new Error('the message did not queue')
  await t.host.update(s => withMessageArrived(s, sentId))
  expect((await t.shown())?.key.label).toBe('Starting…')
  await t.host.update(s => turnEnded(s, at + 1, at + 1, 'cancelled'))

  expect((await t.shown())?.key).toMatchObject({ label: 'Open again' })
  expect((await t.shown())?.key.isOut).toBeUndefined()
})

test('a press reads Opening… until its host records it, and the next Open is a new press', async () => {
  const t = await metGoal(result())
  const view = sessionView(await t.host.read(), await t.host.now(), 0, NO_HOLDS)
  const lastBefore = lastActionKey(view, 'goal-result')
  const out = {
    pressId: 1,
    rowId: 'goal-result',
    action: 'open-result',
    kind: 'local',
    isReply: false,
    at: 2,
    lastBefore,
  }
  const keyIn = (v: typeof view) => withUnshownReplies(v, { 1: out } as never).statusPage.goal?.result?.key
  expect(keyIn(view)).toMatchObject({ label: 'Opening…', isOut: true })

  await press(t.host, OPEN, false, NO_HOLDS)
  const after = sessionView(await t.host.read(), await t.host.now(), 0, NO_HOLDS)
  expect(keyIn(after)?.label).toBe('✓ Opened')
})

test('a look that found no server asks the agent the same way, and one that opened the page sends nothing', async () => {
  const silent = await metGoal(result())
  const part = { kind: 'open' as const, name: 'localhost:5173', isCommand: false }
  const ranAs = async (t: typeof silent, error: string | null) =>
    (await startPress(t.host, OPEN, false, NO_HOLDS, undefined, [], undefined, { error, parts: [part] })).finish()

  await ranAs(silent, NOTHING_ANSWERS)
  expect(silent.delivered).toHaveLength(1)
  expect(silent.performed).toEqual([])

  const opened = await metGoal(result(), NO_CONNECTION)
  await ranAs(opened, null)
  expect(opened.delivered).toEqual([])
  expect((await opened.shown())?.key.label).toBe('✓ Opened')
})

for (const open of ['https://postcards.example.com/try', '/repo/out/postcard.pdf'])
  test(`Open on ${open} opens it without looking for a server`, async () => {
    const t = await metGoal(result({ open }), NO_CONNECTION)
    await press(t.host, OPEN, false, NO_HOLDS)

    expect(t.performed.map(e => (e.kind === 'open' ? e.target : e.kind))).toEqual([open])
    expect(t.delivered).toEqual([])
  })

test('an open that fails says why under the button, which still reads Open', async () => {
  const t = await metGoal(result({ open: '/repo/out/postcard.pdf' }))
  t.host.perform = async () => 'it no longer exists'
  await press(t.host, OPEN, false, NO_HOLDS)
  const shown = await t.shown()

  expect(shown?.key.label).toBe('Open')
  expect(shown?.note).toMatchObject({ tone: 'error' })
  expect(shown?.note?.text).toContain('it no longer exists')
})

test('a goal that is open, or that gave nothing to open, offers no button, and a press drawn for it runs nothing', async () => {
  const t = await metGoal(result())
  await t.host.update(s => ({ ...s, ledger: { ...s.ledger, overview: made(result(), null) } }))

  expect(await t.shown()).toBeNull()
  const outcome = await press(t.host, OPEN, false, NO_HOLDS)
  expect(outcome.note).toBe('stale')
  expect([t.performed, t.delivered, t.asked]).toEqual([[], [], []])
})

test('what the agent gives after a press starts with a fresh Open', async () => {
  const t = await metGoal(result({ open: '/repo/a.pdf' }))
  await press(t.host, OPEN, false, NO_HOLDS)
  const later = (await t.host.now()) + 1
  await t.host.update(s => ({
    ...s,
    ledger: { ...s.ledger, overview: made(result({ open: '/repo/b.pdf', at: later })) },
  }))

  expect((await t.shown())?.key.label).toBe('Open')
})
