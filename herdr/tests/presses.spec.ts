import { expect, test } from 'bun:test'

import type { Delivery } from '../../types'
import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { prMarkId } from '../../core/view/pr-rows'
import { isStatusUnderActions } from '../../core/view/feedback'
import { pendingResult } from '../../core/view/pressed'
import { demoSession } from '../../core/view/demo'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { ListInput } from '../../core/view/timing'
import { button } from '../src/blocks'
import type { Block, RowBlock } from '../src/blocks'
import { reasonsId } from '../src/control-lines'
import { tabBlocks } from '../src/draw'
import { keyMove } from '../src/keys'
import { HERDR_LOOK, applyEvents } from '../src/controller'
import { freshUi } from '../../core/view/ui-controller-types'
import type { SessionView } from '../../core/view/session-view'
import { SENDING } from '../../core/view/unshown-press'
import { drawOuts, notAppliedText } from '../src/out'
import { pressFileText } from '../../core/remote/herdr-press-write'
import { readSession } from '../../core/remote/herdr-read'
import { screenOf } from '../src/screen'
import { timeLeftDraws, timeLeftShare } from '../src/time-left'
import { AGENT, NOW, demoScreen, dismissedPr, lookPresses, uiOn } from './fixtures'
import { PressQueue } from '../src/press-queue'
import { endedOf, fakeIo, open, opts, outOn, rowId, target } from './queue-fixtures'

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
  if (!sent.ok || !isPressFile(sent.file)) throw new Error('Missing refresh press')
  expect(sent.file.press).toEqual({ action: 'pr-refresh' })
  expect('result' in sent.file).toBe(false)
})

test('only the pressed button draws out, and its row reads Sending… or the look’s own result, in the error color or with its ✓ in the tint of a done result', () => {
  const screen = demoScreen()
  const row = screen.view.needsYou.questions.find(r => r.state.is === 'open')!
  const blocks = tabBlocks(screen, uiOn('needsYou', { selected: row.id, optionsShown: [row.id, reasonsId(row.id)] }))
  const drawn = rowsOf(blocks).find(b => b.id === row.id)!
  const presses = drawn.buttons.filter(b => b.does.is === 'press')
  expect(presses.length).toBeGreaterThan(1)
  const after = rowsOf(drawOuts(blocks, [outOn(row.id, { action: 'explain' })], {})).find(b => b.id === row.id)!
  expect(after.buttons.filter(b => b.isOut).map(b => b.does.is === 'press' && b.does.press.action)).toEqual(['explain'])
  expect(after.feedback?.text).toBe(SENDING)
  const open = [{ kind: 'open' as const, target: '/a/plan.md', name: 'plan.md' }]
  const failed = { ...pendingResult(open, NOW), state: 'failed' as const }
  failed.parts[0] = { ...failed.parts[0]!, error: 'no such file' }
  const ran = rowsOf(drawOuts(blocks, [outOn(row.id, { result: failed })], {})).find(b => b.id === row.id)!
  expect(ran.feedback).toMatchObject({ text: 'Could not open plan.md: no such file', tone: 'error' })
  const opened = { ...pendingResult(open, NOW), state: 'done' as const }
  const done = rowsOf(drawOuts(blocks, [outOn(row.id, { result: opened })], {})).find(b => b.id === row.id)!
  expect(done.feedback).toMatchObject({ text: '✓ Opened plan.md', tone: 'muted', ran: opened })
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

test('an open that ran while its session’s machine can’t be reached ends with how it ran, and its button takes a press again', async () => {
  const queue = new PressQueue(fakeIo({ write: async () => ({ unsure: 'box is unreachable' }) }).io)
  const press = { action: 'done' as const, id: rowId }
  const pressAs = async (uiPressId: number, error: string | null) => {
    const sent = queue.send(target, press, { ...opts('Open plan', 'local', uiPressId), effects: open })
    if (sent.is !== 'sent') throw new Error('refused')
    await sent.finish(
      async (_effects, pending) => ({
        ...pending,
        state: error === null ? 'done' : 'failed',
        parts: pending.parts.map(p => ({ ...p, error })),
      }),
      () => undefined,
    )
  }
  await pressAs(1, 'box can’t be reached')
  expect(queue.outs).toEqual([])
  expect(queue.lines[rowId]?.text).toBe('Could not open plan.md: box can’t be reached')
  expect(endedOf(queue).map(e => e.outcome.error)).toEqual(['box can’t be reached'])
  await pressAs(2, null)
  expect(queue.lines[rowId]?.text).toBe('✓ Opened plan.md')
  expect(queue.fadesAt(null)).toBe(NOW + SETTLED_MS)
})

test('keys switch tabs, step rows, press a selected row’s hotkey, go back, open and close Help, and leave the look', () => {
  const screen = demoScreen()
  const tabs = [
    { id: 'needsYou' as const, label: 'Asks', symbol: '', badge: null, isSelected: true },
    { id: 'findings' as const, label: 'Finds', symbol: '', badge: null, isSelected: false },
  ]
  const blocks = tabBlocks(screen, uiOn('needsYou'))
  const ids = rowsOf(blocks)
    .filter(r => r.isSelectable)
    .map(r => r.id)
  expect(keyMove('right', tabs, blocks, null)).toEqual({ is: 'tab', tab: 'findings' })
  expect(keyMove('left', tabs, blocks, null)).toEqual({ is: 'tab', tab: 'findings' })
  expect(keyMove('j', tabs, blocks, null)).toEqual({ is: 'event', event: { type: 'step', by: 1, ids } })
  expect(keyMove('k', tabs, blocks, null)).toEqual({ is: 'event', event: { type: 'step', by: -1, ids } })
  const picked = tabBlocks(screen, uiOn('needsYou', { selected: ids[0]! }))
  const pickedRow = rowsOf(picked).find(r => r.isSelected)!
  const hotkeyed = pickedRow.buttons.find(b => b.hotkey !== null)!
  const pressed = { is: 'press' as const, button: hotkeyed, rowId: pickedRow.id }
  expect(keyMove(hotkeyed.hotkey!, tabs, picked, null)).toEqual(pressed)
  expect(keyMove('escape', tabs, blocks, null)).toEqual({ is: 'leave' })
  expect(keyMove('backspace', tabs, blocks, null)).toEqual({ is: 'back' })
  expect(keyMove('.', tabs, blocks, null)).toEqual({ is: 'here' })
  expect(keyMove('?', tabs, blocks, null)).toEqual({ is: 'help' })
  expect(['?', 'backspace', 'escape', 'right', 'j'].map(key => keyMove(key, tabs, blocks, null, true)?.is)).toEqual([
    'help',
    'help',
    'help',
    undefined,
    undefined,
  ])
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
  expect(keyMove('u', ASKS, blocks, null, false, () => true)).toBeNull()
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

test('once Undo ends, a row the list holds has no Undo and u skips it, and a row nothing holds folds', () => {
  const at = NOW - SETTLED_MS - 500
  const held = dismissedRows({ d8: at }, at - 1000, { since: at, last: NOW - 100 })
  expect(rowsOf(held.blocks).find(r => r.id === 'd8')).toMatchObject({ settled: { label: expect.any(String) } })
  expect(undoOf(held.blocks, 'd8')).toBeUndefined()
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
  expect(undoOf(drawOuts(blocks, [], {}), 'd8')).toBeUndefined()
})

test('a settled answer whose Cancel ended keeps its words for as long as its message waits for the agent', () => {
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
      { is: 'session', terminal: 't1', sessionId: 's1', machine: null, appHome: null, agent: 'Claude' },
      read,
      uiOn('needsYou'),
      lookPresses(read, holds, now),
    )
  }
  const queued = { state: 'queued' as const, message: 'Pinch' }
  const drawn = (delivery: Delivery, now: number) => {
    const screen = screenAt(delivery, now)
    const row = rowsOf(screen.is === 'inbox' ? screen.blocks : []).find(r => r.id === 'd11')
    return [row?.settled?.label, row?.buttons.map(b => b.label)]
  }
  expect([
    drawn({ state: 'held', message: 'Pinch', until: at + SETTLED_MS, by: null }, NOW),
    drawn(queued, NOW),
    drawn(queued, NOW + 60_000),
  ]).toEqual([
    ['Sending: Pinch', []],
    ['Queued: Pinch', []],
    ['Queued: Pinch', []],
  ])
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
