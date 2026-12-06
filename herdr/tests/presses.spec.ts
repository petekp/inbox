import { expect, test } from 'bun:test'

import type { Delivery } from '../../types'
import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { prCheckId, prMarkId, prSyncOf, prThreadId, splitFollowUps, threadSentIn } from '../../core/view/pr-rows'
import { checkActions, prBlockActions, threadActions } from '../../core/view/pr-tab'
import { isStatusUnderActions } from '../../core/view/feedback'
import { pendingResult } from '../../core/view/pressed'
import type { PrPlan } from '../../core/view/pr-press'
import { demoSession } from '../../core/view/demo'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, QUEUED_AFTER_MS, SETTLED_MS } from '../../core/view/timing'
import type { ListInput } from '../../core/view/timing'
import { button } from '../src/blocks'
import type { Block, Button, RowBlock } from '../src/blocks'
import { HOLD_MS } from '../src/block-glide'
import { tabBlocks } from '../src/draw'
import { keyMove } from '../src/keys'
import { HERDR_LOOK, applyEvents } from '../src/controller'
import { readWakeAt } from '../../core/view/ui-controller-clock'
import { freshUi } from '../../core/view/ui-controller-types'
import type { SessionView } from '../../core/view/session-view'
import { SENDING, sendingFeedback } from '../../core/view/unshown-press'
import { GIVE_UP_MS, drawOuts, notAppliedText, rowSignature, settleOuts } from '../src/out'
import type { Out } from '../src/out'
import { pressFileText } from '../../core/remote/herdr-press-write'
import { readSession } from '../../core/remote/herdr-read'
import { screenOf } from '../src/screen'
import { timeLeftDraws, timeLeftShare } from '../src/time-left'
import { SpentLeaves } from '../src/spent-leaves'
import { AGENT, NOW, demoScreen, dismissedPr, lookPresses, uiOn } from './fixtures'

const rowsOf = (blocks: Block[]) => blocks.filter((b): b is RowBlock => b.kind === 'row')

test('a press file the look writes reads as a press in the hosts’ format, with its holds and its open’s result', () => {
  const holds = { replies: { q1: NOW }, discarded: {}, shownSince: NOW, listInput: null, undoShown: ['x'] }
  const read = pressFile(pressFileText('p1', NOW, { action: 'done', id: 'q1' }, holds, { error: null }))
  expect(read.ok && read.file).toMatchObject({
    id: 'p1',
    press: { action: 'done', id: 'q1' },
    holds: { replies: { q1: NOW }, shownSince: NOW },
    result: { error: null },
  })
  expect(read.ok && isPressFile(read.file) && 'undoShown' in read.file.holds).toBe(false)
  const sent = pressFile(pressFileText('p2', NOW, { action: 'pr-refresh' }, NO_HOLDS))
  expect(sent.ok && 'result' in sent.file).toBe(false)
})

function outOn(rowId: string, overrides: Partial<Out> = {}): Out {
  const { view } = demoScreen()
  return {
    pressId: 'p5',
    uiPressId: 5,
    rowId,
    path: '/x',
    action: 'discuss',
    kind: 'talk',
    label: 'Discuss',
    pending: sendingFeedback(NOW),
    result: null,
    before: rowSignature(view, rowId),
    isWritten: true,
    waitingSince: NOW,
    isTaken: false,
    shown: null,
    behind: null,
    ...overrides,
  }
}

test('a press waits until its file is written, and by the give-up time reads not confirmed if taken, else goes back', () => {
  const { view } = demoScreen()
  const rowId = view.needsYou.questions[0]!.id
  expect(settleOuts([outOn(rowId, { before: 'other' })], view, null, NOW).outs).toEqual([])
  const unwritten = outOn(rowId, { isWritten: false, waitingSince: null, isTaken: true })
  expect(settleOuts([unwritten], view, null, NOW + GIVE_UP_MS * 2).outs).toEqual([unwritten])
  expect(settleOuts([outOn(rowId, { isTaken: true })], view, null, NOW + 100).outs.length).toBe(1)
  const taken = settleOuts([outOn(rowId, { isTaken: true })], view, null, NOW + GIVE_UP_MS)
  expect(taken.lines[rowId]?.text).toBe('Not confirmed: Discuss')
  expect(taken.ended).toEqual([{ uiPressId: 5, outcome: { error: null, note: null, isUnconfirmed: true } }])
  const lost = settleOuts([outOn(rowId)], view, null, NOW + GIVE_UP_MS)
  expect(lost.outs).toEqual([])
  expect(lost.toClaim.map(o => o.rowId)).toEqual([rowId])
})

test('the host’s last press ends the press it names, and a taken press older than it reads not confirmed at once', () => {
  const { view } = demoScreen()
  const rowId = view.needsYou.questions[0]!.id
  const out = outOn(rowId)
  const applied = settleOuts([out], view, { id: out.pressId, outcome: 'applied' }, NOW + 100)
  expect(applied).toEqual({
    outs: [],
    lines: {},
    ended: [{ uiPressId: 5, outcome: { error: null, note: null, isUnconfirmed: false } }],
    toClaim: [],
  })
  const stale = settleOuts([out], view, { id: out.pressId, outcome: 'stale' }, NOW + 100)
  expect(stale.ended.map(e => e.outcome.note)).toEqual(['stale'])
  expect(settleOuts([out], view, { id: 'p6', outcome: 'applied' }, NOW + 100).outs).toEqual([out])
  const taken = outOn(rowId, { isTaken: true, reply: 'Call it hello' })
  expect(settleOuts([taken], view, { id: 'p4', outcome: 'applied' }, NOW + 100).outs).toEqual([taken])
  const passed = settleOuts([taken], view, { id: 'p6', outcome: 'applied' }, NOW + 100)
  expect(passed.outs).toEqual([])
  expect(passed.lines[rowId]?.text).toBe('Reply not confirmed: Call it hello')
})

test('every press button on a row with a press out draws out, and its row reads Sending… or the look’s own result, in the error color or in the done color of its ✓', () => {
  const screen = demoScreen()
  const row = screen.view.needsYou.questions.find(r => r.state.is === 'open')!
  const blocks = tabBlocks(screen, uiOn('needsYou', { selected: row.id }))
  const drawn = rowsOf(blocks).find(b => b.id === row.id)!
  const presses = drawn.buttons.filter(b => b.does.is === 'press')
  expect(presses.length).toBeGreaterThan(1)
  const out = outOn(row.id)
  const after = rowsOf(drawOuts(blocks, [out], {})).find(b => b.id === row.id)!
  expect(after.buttons.filter(b => b.isOut).map(b => b.id)).toEqual(presses.map(b => b.id))
  expect(after.feedback?.text).toBe(SENDING)
  const open = [{ kind: 'open' as const, target: '/a/plan.md', name: 'plan.md' }]
  const failed = { ...pendingResult(open, NOW), state: 'failed' as const }
  failed.parts[0] = { ...failed.parts[0]!, error: 'no such file' }
  const ran = rowsOf(drawOuts(blocks, [outOn(row.id, { result: failed })], {})).find(b => b.id === row.id)!
  expect(ran.feedback).toMatchObject({ text: 'Could not open plan.md: no such file', tone: 'error' })
  const opened = { ...pendingResult(open, NOW), state: 'done' as const }
  const done = rowsOf(drawOuts(blocks, [outOn(row.id, { result: opened })], {})).find(b => b.id === row.id)!
  expect(done.feedback).toMatchObject({ text: '✓ Opened plan.md', tone: 'done' })
})

test('a press keeps its status under an open row’s buttons until it ends, even once the look’s own open is done', () => {
  const screen = demoScreen()
  const row = screen.view.needsYou.questions.find(r => r.state.is === 'open')!
  const blocks = tabBlocks(screen, uiOn('needsYou', { selected: row.id }))
  const open = [{ kind: 'open' as const, target: '/a/plan.md', name: 'plan.md' }]
  const opening = pendingResult(open, NOW)
  const outs = [
    outOn(row.id),
    outOn(row.id, { pending: { is: 'local', result: opening } }),
    outOn(row.id, { pending: { is: 'local', result: opening }, result: { ...opening, state: 'done' } }),
  ]
  const sources = outs.map(o => rowsOf(drawOuts(blocks, [o], {})).find(b => b.id === row.id)!.feedback!.source)
  expect(sources.map(s => isStatusUnderActions(s, true))).toEqual([true, true, true])
  const ended = rowsOf(drawOuts(blocks, [], { [row.id]: notAppliedText('no answer.') })).find(b => b.id === row.id)!
  expect(isStatusUnderActions(ended.feedback!.source, true)).toBe(false)
})

const planLabels = (p: PrPlan) => [...(p.sessionKey ? [p.sessionKey.label] : []), ...p.actions.map(a => a.label)]

test('the PRs tab draws each PR’s and each selected row’s buttons in the shared plans’ order', () => {
  const screen = demoScreen()
  const { view } = screen
  const presses = { lastActions: view.lastActions, turns: view.turns, now: NOW }
  const isSent = threadSentIn(view.lastActions)
  const open = view.prs.drawn.filter(d => d.state.is === 'open').map(d => d.pr)
  const blocks = tabBlocks(screen, uiOn('prs'))
  for (const pr of open) {
    const drawn = blocks.find(b => b.kind === 'pr' && b.id === prMarkId(pr.ref))
    const planned = planLabels(
      prBlockActions(pr, isSent, view.prs.branchRef, presses, prSyncOf(view.sync, pr.ref), true),
    )
    expect(drawn?.kind === 'pr' && drawn.buttons.map(b => b.label)).toEqual(planned)
  }
  const selectable = rowsOf(blocks).filter(r => r.isSelectable)
  expect(selectable.length).toBeGreaterThan(0)
  for (const row of selectable) {
    const selected = rowsOf(tabBlocks(screen, uiOn('prs', { selected: row.id }))).find(r => r.id === row.id)!
    const planned = open.flatMap(pr => [
      ...pr.threads
        .filter(t => prThreadId(pr, t) === row.id)
        .map(t => threadActions(pr, t, presses, true))
        .map(p =>
          planLabels({ ...p, actions: [...splitFollowUps(p.actions).keys, ...splitFollowUps(p.actions).more] }),
        ),
      ...pr.checks.filter(c => prCheckId(pr, c) === row.id).map(c => planLabels(checkActions(pr, c, presses, true))),
    ])
    expect(planned).toEqual([selected.buttons.map(b => b.label)])
  }
})

test('keys switch tabs, step rows, press a selected row’s hotkey, and leave the look', () => {
  const screen = demoScreen()
  const tabs = [
    { id: 'needsYou' as const, label: 'Asks', symbol: '', badge: null, isSelected: true },
    { id: 'findings' as const, label: 'Finds', symbol: '', badge: null, isSelected: false },
  ]
  const blocks = tabBlocks(screen, uiOn('needsYou'))
  const ids = rowsOf(blocks)
    .filter(r => r.isSelectable)
    .map(r => r.id)
  expect(keyMove('right', tabs, blocks, null)).toEqual({ is: 'event', event: { type: 'show-tab', tab: 'findings' } })
  expect(keyMove('left', tabs, blocks, null)).toEqual({ is: 'event', event: { type: 'show-tab', tab: 'findings' } })
  expect(keyMove('j', tabs, blocks, null)).toEqual({ is: 'event', event: { type: 'step', by: 1, ids } })
  expect(keyMove('k', tabs, blocks, null)).toEqual({ is: 'event', event: { type: 'step', by: -1, ids } })
  const picked = tabBlocks(screen, uiOn('needsYou', { selected: ids[0]! }))
  const hotkeyed = rowsOf(picked)
    .find(r => r.isSelected)!
    .buttons.find(b => b.hotkey !== null)!
  expect(keyMove(hotkeyed.hotkey!, tabs, picked, null)).toEqual({ is: 'press', button: hotkeyed })
  expect(keyMove('escape', tabs, blocks, null)).toEqual({ is: 'leave' })
})

const ASKS = [{ id: 'needsYou' as const, label: 'Asks', symbol: '', badge: null, isSelected: true }]

function dismissedRows(
  ats: Record<string, number>,
  shownSince: number,
  listInput: ListInput | null = null,
  undoOut: string[] = [],
) {
  const s = demoSession(NOW, AGENT)
  const closed = s.ledger.closed.map(c => {
    const at = ats[c.id]
    if (at === undefined) return c
    const item = { ...s.ledger.items[0]!, id: c.id, ask: c.ask }
    return { ...c, at, how: 'dismissed' as const, outcome: 'dismissed', item }
  })
  const holds = { replies: {}, discarded: {}, shownSince, listInput, undoOut }
  const view = sessionView({ ...s, ledger: { ...s.ledger, closed } }, NOW, SETTLED_MS, holds)
  return { view, blocks: tabBlocks({ ...demoScreen(), view, shownSince }, uiOn('needsYou')) }
}

const pressOfKey = (view: SessionView, ui = freshUi(HERDR_LOOK)) => {
  const applied = applyEvents(ui, view, [{ type: 'undo-key' }], NOW)
  const c = applied.commands.find(c => c.kind === 'press')

  return { ui: applied.ui, press: c?.kind === 'press' ? c.press : null }
}

const undoOf = (blocks: Block[], id: string) =>
  rowsOf(blocks)
    .find(r => r.id === id)
    ?.buttons.find(b => b.id === `${id} undo`)

test('u presses the Undo of the row dismissed last, whose fill empties', () => {
  const { view, blocks } = dismissedRows({ d8: NOW - 900, d7: NOW - 500 }, NOW - 1000)
  const [older, newer] = [undoOf(blocks, 'd8'), undoOf(blocks, 'd7')]
  expect([older?.isOut, newer?.isOut]).toEqual([false, false])
  expect(newer?.does).toMatchObject({ is: 'press', press: { action: 'undo', id: 'd7' } })
  expect(newer?.runsOutAt).toBe(NOW - 500 + SETTLED_MS)
  expect(keyMove('u', ASKS, blocks, null)).toEqual({ is: 'event', event: { type: 'undo-key' } })
  expect(keyMove('u', ASKS, blocks, null, true)).toBeNull()
  expect(pressOfKey(view).press).toEqual({ action: 'undo', id: 'd7' })
  expect(timeLeftDraws(blocks, new Map(), NOW).get('d7 undo')).toEqual({ is: 'emptying' })
})

test('while the last Undo’s press is out, u does nothing and that Undo’s fill holds the share it had', () => {
  const { view, blocks } = dismissedRows({ d8: NOW - 900, d7: NOW - 500 }, NOW - 1000)
  const out = drawOuts(blocks, [outOn('d7', { action: 'undo', label: 'Undo' })], {})
  expect([undoOf(out, 'd8')?.isOut, undoOf(out, 'd7')?.isOut]).toEqual([false, true])
  const pressed = pressOfKey(view)
  expect(pressOfKey(view, pressed.ui).press).toBeNull()
  const running = timeLeftDraws(blocks, new Map(), NOW)
  const paused = timeLeftDraws(out, running, NOW + 1000)
  const share = timeLeftShare(NOW - 500 + SETTLED_MS, NOW + 1000)
  expect(paused.get('d7 undo')).toEqual({ is: 'paused', share })
  expect(timeLeftDraws(out, paused, NOW + 3000).get('d7 undo')).toEqual({ is: 'paused', share })
})

test('once Undo ends, a row the list holds keeps a spent Undo that u skips, and a row nothing holds folds', () => {
  const at = NOW - SETTLED_MS - 500
  const held = dismissedRows({ d8: at }, at - 1000, { since: at, last: NOW - 100 })
  const spent = undoOf(held.blocks, 'd8')
  expect(spent).toMatchObject({ label: 'Undo', isSpent: true, does: { is: 'nothing' } })
  expect(pressOfKey(held.view).press).toBeNull()
  expect(timeLeftDraws(held.blocks, new Map(), NOW).size).toBe(0)
  const folded = dismissedRows({ d8: at }, at - 1000)
  expect(rowsOf(folded.blocks).find(r => r.id === 'd8')).toBeUndefined()
})

test('an Undo whose press is still out when its time ends stays drawn out in its place until the press ends', () => {
  const at = NOW - SETTLED_MS - 500
  const input = { since: at, last: NOW - 100 }
  const { blocks } = dismissedRows({ d8: at }, at - 1000, input)
  const withOut = dismissedRows({ d8: at }, at - 1000, input, ['d8']).blocks
  const out = drawOuts(withOut, [outOn('d8', { action: 'undo', label: 'Undo' })], {})
  expect(undoOf(out, 'd8')).toMatchObject({ label: 'Undo', isOut: true })
  expect(undoOf(out, 'd8')?.isSpent).toBeUndefined()
  expect(rowsOf(out).find(r => r.id === 'd8')?.buttons.length).toBe(
    rowsOf(blocks).find(r => r.id === 'd8')?.buttons.length,
  )
  expect(undoOf(drawOuts(blocks, [], {}), 'd8')?.isSpent).toBe(true)
})

test('a settled answer keeps its spent Undo until its message has waited for the agent past Undo’s end, then fades it out before its place closes however late its leave first draws, and the look draws again then', () => {
  const at = NOW - SETTLED_MS - 500
  const s = demoSession(NOW, AGENT)
  const item = s.ledger.items.find(i => i.id === 'd11')!
  const ledger = {
    ...s.ledger,
    items: s.ledger.items.filter(i => i.id !== 'd11'),
    closed: [
      ...s.ledger.closed,
      { id: 'd11', kind: 'question' as const, ask: item.ask, how: 'answered' as const, outcome: 'Pinch', at, item },
    ],
  }
  const screenAt = (delivery: Delivery, now: number) => {
    const last = { kind: 'mark' as const, action: 'answer', text: 'Pinch', at, turnsStarted: 14, delivery }
    const session = { ...s, ledger, lastActions: { ...s.lastActions, d11: last } }
    const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: now }
    const read = readSession(JSON.stringify(herdrEnvelope(source, session)))
    const holds = { ...NO_HOLDS, shownSince: at - 1000 }
    return screenOf(
      { is: 'session', terminal: 't1', sessionId: 's1', machine: null, appHome: null },
      read,
      uiOn('needsYou'),
      lookPresses(read, holds, now),
    )
  }
  const formOf = (b: Button) => (b.leftAt !== undefined ? 'leaving ' : b.isSpent ? 'spent ' : '')
  const queued = { state: 'queued' as const, message: 'Pinch' }
  const placeEndsAt = at + SETTLED_MS + QUEUED_AFTER_MS
  for (const leaveDrawnAt of [placeEndsAt, placeEndsAt + 200]) {
    const leaves = new SpentLeaves()
    const drawn = (delivery: Delivery, now: number) => {
      const screen = screenAt(delivery, now)
      const blocks = screen.is === 'inbox' ? leaves.drew(screen.blocks, now, false) : []
      const row = rowsOf(blocks).find(r => r.id === 'd11')
      return [row?.settled?.label, row?.buttons.map(b => `${formOf(b)}${b.label}`)]
    }
    const held = drawn({ state: 'held', message: 'Pinch', until: at + SETTLED_MS, by: null }, NOW)
    const queuedAt = [NOW, leaveDrawnAt, leaveDrawnAt + HOLD_MS - 1, leaveDrawnAt + HOLD_MS]
    expect([held, ...queuedAt.map(now => drawn(queued, now))]).toEqual([
      ['Pinch', ['spent Undo']],
      ['Queued: Pinch', ['spent Undo']],
      ['Queued: Pinch', ['leaving Undo']],
      ['Queued: Pinch', ['leaving Undo']],
      ['Queued: Pinch', []],
    ])
  }
  const ui = freshUi(HERDR_LOOK)
  const released = screenAt(queued, NOW)
  expect(released.is === 'inbox' && readWakeAt(ui, released.view, placeEndsAt - 1)).toBe(placeEndsAt)
})

test('u presses a dismissed PR’s Undo, which runs out with the settle window', () => {
  const ref = 'acme/visor#29'
  const { view, blocks } = dismissedPr(ref)
  const undo = undoOf(blocks, prMarkId(ref))
  expect(undo?.runsOutAt).toBe(NOW - 500 + SETTLED_MS)
  const prs = [{ id: 'prs' as const, label: 'PRs', symbol: '', badge: null, isSelected: true }]
  expect(keyMove('u', prs, blocks, null)).toEqual({ is: 'event', event: { type: 'undo-key' } })
  expect(pressOfKey(view, freshUi(HERDR_LOOK, 'prs')).press).toEqual({ action: 'pr-undo', ref })
})

test('a dismissed PR’s Undo whose press is still out when its time ends stays drawn out until the press ends', () => {
  const ref = 'acme/visor#29'
  const at = NOW - SETTLED_MS - 500
  const out = outOn(prMarkId(ref), { action: 'pr-undo', label: 'Undo' })
  const kept = drawOuts(dismissedPr(ref, at, [prMarkId(ref)]).blocks, [out], {})
  expect(undoOf(kept, prMarkId(ref))).toMatchObject({ label: 'Undo', isOut: true })
  expect(undoOf(dismissedPr(ref, at).blocks, prMarkId(ref))).toBeUndefined()
})

test('an Undo’s fill shows the whole of its time at the start, half in the middle, and none at the end or after', () => {
  const runsOutAt = NOW + SETTLED_MS
  expect(timeLeftShare(runsOutAt, NOW)).toBe(1)
  expect(timeLeftShare(runsOutAt, NOW + SETTLED_MS / 2)).toBe(0.5)
  expect(timeLeftShare(runsOutAt, runsOutAt)).toBe(0)
  expect(timeLeftShare(runsOutAt, runsOutAt + 1000)).toBe(0)
  const undo = { ...button('d8 undo', 'Undo', 'quiet'), runsOutAt }
  expect(
    timeLeftDraws([{ ...rowsOf(tabBlocks(demoScreen(), uiOn('needsYou')))[0]!, buttons: [undo] }], new Map(), runsOutAt)
      .size,
  ).toBe(0)
})

test('while a field is open, keys type into it and escape closes it, keeping its draft', () => {
  const [firstId] = rowsOf(tabBlocks(demoScreen(), uiOn('needsYou')))
    .filter(r => r.isSelectable)
    .map(r => r.id)
  const blocks = tabBlocks(demoScreen(), uiOn('needsYou', { selected: firstId! }))
  const first = rowsOf(blocks).find(r => r.id === firstId)
  const tabs = [{ id: 'needsYou' as const, label: 'Asks', symbol: '', badge: null, isSelected: true }]
  expect(['j', 'right', first!.buttons[0]!.hotkey ?? 'x'].map(k => keyMove(k, tabs, blocks, first!.id))).toEqual([
    null,
    null,
    null,
  ])
  expect(keyMove('escape', tabs, blocks, first!.id)).toEqual({
    is: 'event',
    event: { type: 'close-field', id: first!.id, isDiscard: false },
  })
})
