import { expect, test } from 'bun:test'

import { closeItem } from '../../core/domain/ledger-close'
import { SETTLED_MS, NO_HOLDS, PRESS_GUARD_MS } from '../../core/view/timing'
import { allRows } from '../../core/view/rows'
import type { RowView } from '../../core/view/rows'
import { sessionView } from '../../core/view/session-view'
import { demoSource, demoState } from '../src/demo'
import { holdsOf } from '../../core/view/ui-controller-reply'
import { INITIAL_UI } from '../src/panel'
import type { PanelScreen, PanelUi } from '../src/panel'
import { applyEvents } from '../src/panel-keys'
import { inputKey } from '../src/panel-view'
import { prMarkId } from '../../core/view/pr-rows'
import {
  cursorLine,
  cursorOf,
  drawn,
  ESC,
  firstQuestion,
  keyed,
  keys,
  NOW,
  onRow,
  plannedLabels,
  screenOf,
  strip,
  text,
  waiting,
  withCursorOn,
} from './panel-harness'

test('t opens a reply field in place of the buttons, and Enter sends the typed words as a type press', () => {
  const screen = screenOf()
  const row = firstQuestion(screen)
  let ui = keyed(screen, onRow(row), 't', NOW).ui
  expect(ui.typing).toBe(row.id)
  for (const ch of ['h', 'i', '🇺🇸']) ui = keyed(screen, ui, ch, NOW, ch).ui
  ui = keyed(screen, ui, 'backspace', NOW).ui
  ui = keyed(screen, ui, 'space', NOW, ' ').ui
  ui = keyed(screen, ui, 'a', NOW, 'a').ui
  expect(text(screen, ui)).toContain('hi a')
  expect(text(screen, ui)).not.toContain(`↵ ${row.item!.rec}`)
  const sent = keyed(screen, ui, 'enter', NOW)
  expect(sent.press).toEqual({ action: 'type', id: row.id, text: 'hi a' })
  expect(sent.ui.typing).toBeNull()
  expect(sent.ui.drafts[row.id]?.text).toBe('hi a')
})

test('text typed or pasted into the reply field drops its terminal controls, so the field draws and sends only what a reader sees', () => {
  const screen = screenOf()
  const row = firstQuestion(screen)
  let ui = keyed(screen, onRow(row), 't', NOW).ui
  ui = keyed(screen, ui, 'x', NOW, 'Ship \x1b[31mit\x1b]52;c;aGk=\x07').ui
  ui = keyed(screen, ui, '\x1b', NOW, '\x1b').ui
  ui = keyed(screen, ui, '!', NOW, '!').ui
  expect(text(screen, ui)).not.toContain('\x1b]52')
  expect(text(screen, ui)).toContain('Ship it!')
  expect(keyed(screen, ui, 'enter', NOW).press).toEqual({ action: 'type', id: row.id, text: 'Ship it!' })
})

test('Shift+Enter, Ctrl+J and a pasted line break each add a line to the reply, and Enter sends it with them', () => {
  const screen = screenOf()
  const row = firstQuestion(screen)
  let ui = keyed(screen, onRow(row), 't', NOW).ui
  ui = keyed(screen, ui, 'a', NOW, 'a').ui
  ui = keyed(screen, ui, 'shift+enter', NOW).ui
  ui = keyed(screen, ui, 'b', NOW, 'b').ui
  ui = keyed(screen, ui, 'ctrl+j', NOW).ui
  ui = keyed(screen, ui, '', NOW, 'c\r\nd').ui
  expect(keyed(screen, ui, 'enter', NOW).press).toEqual({ action: 'type', id: row.id, text: 'a\nb\nc\nd' })
})

test('the line feed Ctrl+J sends adds a line even where omp names it Enter, and Enter sends', () => {
  const namesBothEnter = (raw: string) => (raw === '\r' || raw === '\n' ? 'enter' : undefined)
  const screen = screenOf()
  const row = firstQuestion(screen)
  let ui = keyed(screen, onRow(row), 't', NOW).ui
  ui = keyed(screen, ui, 'a', NOW, 'a').ui
  const lineFeed = keyed(screen, ui, inputKey('\n', namesBothEnter), NOW)
  expect(lineFeed.press).toBeUndefined()
  ui = keyed(screen, lineFeed.ui, 'b', NOW, 'b').ui
  expect(keyed(screen, ui, inputKey('\r', namesBothEnter), NOW).press).toEqual({
    action: 'type',
    id: row.id,
    text: 'a\nb',
  })
})

test('Enter in an empty reply field sends nothing', () => {
  const screen = screenOf()
  const ui = keyed(screen, onRow(firstQuestion(screen)), 't', NOW).ui
  const result = keyed(screen, ui, 'enter', NOW)
  expect(result.press).toBeUndefined()
  expect(result.ui.typing).not.toBeNull()
})

test('Esc in the reply field closes the field and keeps the draft held', () => {
  const screen = screenOf()
  const row = firstQuestion(screen)
  let ui = keyed(screen, onRow(row), 't', NOW).ui
  ui = keyed(screen, ui, 'o', NOW, 'o').ui
  const cancelled = keyed(screen, ui, 'escape', NOW)
  expect(cancelled.close).toBeUndefined()
  expect(cancelled.ui.typing).toBeNull()
  expect(cancelled.ui.drafts[row.id]?.text).toBe('o')
  expect(Object.keys(holdsOf(cancelled.ui, NOW).replies)).toEqual([row.id])
  expect(keyed(screen, cancelled.ui, 'escape', NOW).close).toBe(true)
})

test('keys in the reply field never switch tabs or move the selection', () => {
  const screen = screenOf()
  const row = firstQuestion(screen)
  const ui = keyed(screen, onRow(row), 't', NOW).ui
  const typed = keyed(screen, ui, '2', NOW, '2').ui
  expect(typed.tab).toBe('needsYou')
  expect(typed.drafts[row.id]?.text).toBe('2')
  expect(cursorOf(keyed(screen, typed, 'down', NOW).ui)).toBe(row.id)
})

test('Discard on a held row drops the draft and records the discard', () => {
  const state = demoState(NOW)
  state.ledger = closeItem(state.ledger, 'd11', { how: 'claude', outcome: 'closed by omp: answered in chat' }, NOW)
  const holds = { replies: { d11: NOW }, discarded: {}, shownSince: NOW, listInput: null }
  const held = { ...screenOf(), view: sessionView(state, NOW, SETTLED_MS, holds) }
  const heldRow = waiting(held, 'd11')
  expect(heldRow.state.is).toBe('held')
  expect(plannedLabels(heldRow)).toEqual(['Reply', 'Discard'])
  const result = keyed(held, onRow(heldRow), 'x', NOW)
  expect(result.press).toBeUndefined()
  expect(result.ui.discarded.d11).toBe(NOW)
})

test('Esc in a held row’s reply field discards the draft, as its label says, and the closed row leaves Asks', () => {
  const state = demoState(NOW)
  state.ledger = closeItem(state.ledger, 'd11', { how: 'claude', outcome: 'closed by omp: answered in chat' }, NOW)
  const holds = { replies: { d11: NOW }, discarded: {}, shownSince: NOW, listInput: null }
  const held = { ...screenOf(), view: sessionView(state, NOW, SETTLED_MS, holds) }
  let ui = keyed(held, onRow(waiting(held, 'd11')), 't', NOW).ui
  ui = keyed(held, ui, 'o', NOW, 'o').ui
  expect(text(held, ui)).toContain('esc Discard')
  const discarded = keyed(held, ui, 'escape', NOW).ui
  expect(discarded.typing).toBeNull()
  expect(discarded.drafts.d11).toBeUndefined()
  expect(discarded.discarded.d11).toBe(NOW)
  const after = { ...held, view: sessionView(state, NOW, SETTLED_MS, holdsOf(discarded, NOW)) }
  expect(allRows(after.view).some(r => r.id === 'd11')).toBe(false)
})

test('a held row’s close label has no ✓, so it draws muted, not in the done color', () => {
  const state = demoState(NOW)
  state.ledger = closeItem(state.ledger, 'd11', { how: 'claude', outcome: 'closed by omp: answered in chat' }, NOW)
  const holds = { replies: { d11: NOW }, drafted: ['d11'], discarded: {}, shownSince: NOW, listInput: null }
  const held = { ...screenOf(), view: sessionView(state, NOW, SETTLED_MS, holds) }
  const line = drawn(held, INITIAL_UI).find(l => l.includes('Closed by omp: answered in chat'))
  expect(line).toContain(`${ESC}2mClosed by omp: answered in chat · Your draft is kept${ESC}22m`)
})

test('a settled row’s long result shows whole over its lines, broken between words', () => {
  const state = demoState(NOW)
  const reason = 'Use the staging box for a week, then move the queue once alerts stay quiet'
  state.ledger = closeItem(state.ledger, 'd14', { how: 'claude', outcome: reason }, NOW)
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
  const screen = { ...screenOf(), view: sessionView(state, NOW, SETTLED_MS, holds) }
  const lines = text(screen, INITIAL_UI, 60).split('\n')
  const first = lines.findIndex(l => l.includes('Use the staging box'))
  const [head = '', next = ''] = lines.slice(first, first + 2).map(l => l.replace(/^[^A-Za-z]+/, '').trim())
  expect(next).not.toBe('')
  expect(`${head} ${next}`).toBe(reason)
})

test('a title whole on a closed row stays whole as the row settles, with an arrival time and without', () => {
  const title = 'Put on the glasses and pair them with this Mac'
  const drawn = (at: number | undefined, isSettled: boolean, width: number) => {
    const state = demoState(NOW)
    for (const i of state.ledger.items) if (i.id === 'd14') i.reportedAt = at
    if (isSettled) state.ledger = closeItem(state.ledger, 'd14', { how: 'claude', outcome: 'Paired' }, NOW)
    const view = sessionView(state, NOW, SETTLED_MS, { ...NO_HOLDS, shownSince: NOW })
    return text({ ...screenOf(), view }, INITIAL_UI, width).includes(title)
  }
  const widths = Array.from({ length: 30 }, (_, i) => 45 + i)
  for (const at of [NOW - 12 * 60_000, undefined])
    expect(widths.filter(w => drawn(at, true, w))).toEqual(widths.filter(w => drawn(at, false, w)))
})

async function afterPresses(...presses: Parameters<ReturnType<typeof demoSource>['press']>[0][]) {
  let now = NOW
  const source = demoSource({
    inboxModel: { modelName: 'Claude Sonnet 5.5', isSignedIn: true },
    now: () => now,
    settleWindowMs: SETTLED_MS,
    version: '1.2.3',
    comparePage: '/omp/dist/compare-page.html',
  })
  const holds = { ...NO_HOLDS, shownSince: NOW }
  for (const [i, p] of presses.entries()) await source.press(p, holds, i + 1)
  const screen = async () => ({ ...(await source.screen(holds, {})), modelName: null })

  return {
    screen,
    advance: async () => {
      now += SETTLED_MS + 1
      presses.forEach((_p, i) => source.demoReply?.(i + 1))
      return screen()
    },
    source,
  }
}

test('a press that waits on the agent reads Explaining and its button keeps its label', async () => {
  const demo = await afterPresses({ action: 'explain', id: 'd11' })
  const screen = await demo.screen()
  const row = waiting(screen, 'd11')
  const out = text(screen, onRow(row))
  expect(out).toContain('Explaining…')
  expect(out).not.toContain('Explain again')
})

test('after the reply, an explained row that stays open reads its result', async () => {
  const demo = await afterPresses({ action: 'explain', id: 'd11' })
  const screen = await demo.advance()
  expect(text(screen, onRow(waiting(screen, 'd11')))).toContain('✓ Explained')
})

test('Done shows Undo until the row leaves, and u undoes it', async () => {
  const demo = await afterPresses({ action: 'done', id: 'd14' })
  const screen = await demo.screen()
  const out = text(screen, INITIAL_UI)
  expect(out).toMatch(/✓  Put on the glasses and pair them with this Mac  Done *\n.* u Undo *$/m)
  for (const width of [46, 30])
    expect(text(screen, INITIAL_UI, width)).toMatch(/✓  Put on the.*\n.*\n[ │]*Done *\n.* u Undo *$/m)
  expect(keyed(screen, INITIAL_UI, 'u', NOW).press).toEqual({ action: 'undo', id: 'd14' })
  const later = text(await demo.advance(), INITIAL_UI)
  expect(later).toContain('Questions')
  expect(later).not.toContain('Put on the glasses')
})

test('an answer keeps its title, color and position after Cancel ends', async () => {
  const row = firstQuestion(screenOf())
  const answer = 'go with the second one, and keep the first as a setting people can turn on'
  const state = demoState(NOW)
  state.ledger = closeItem(state.ledger, row.id, { how: 'answered', outcome: answer }, NOW)
  state.lastActions = {
    [row.id]: {
      kind: 'mark',
      action: 'answer',
      text: answer,
      at: NOW,
      delivery: { state: 'held', message: answer, until: NOW + SETTLED_MS, by: null },
    },
  }
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
  const linesAt = (now: number) => {
    const lines = drawn({ ...screenOf(), view: sessionView(state, now, SETTLED_MS, holds) }, INITIAL_UI, 60)
    const at = lines.findIndex(l => strip(l).includes('Dismiss a glance with a pinch'))

    if (at < 0) throw new Error('No title')
    const buttonAt = lines.findIndex(l => /^ │ +u Cancel$/.test(strip(l).trimEnd()))
    const end = buttonAt < 0 ? lines.findIndex((l, n) => n > at && strip(l).includes('├─')) : buttonAt
    return { title: lines[at] ?? '', result: lines.slice(at + 1, end), buttonAt }
  }
  const held = linesAt(NOW)
  const ended = linesAt(NOW + SETTLED_MS)
  expect(held.result.join(' ')).toContain('Sending: ')
  expect(ended.buttonAt).toBe(-1)
  expect(ended.title).toBe(held.title)
  expect(ended.title).not.toContain(`${ESC}2mDismiss`)
  expect(ended.result).toEqual(held.result)
})

test('Down moves the cursor off a settled row', async () => {
  const demo = await afterPresses({ action: 'done', id: 'd14' })
  const screen = await demo.screen()
  const done = waiting(screen, 'd14')
  expect(done.state.is).toBe('settled')
  const ui = onRow(done)
  const first = firstQuestion(screen)
  expect(cursorLine(screen, ui)).toContain(first.title)
  const next = keys(screen, ui, 'down')
  const row = waiting(screen, cursorOf(next))
  expect(row.id).not.toBe(first.id)
  expect(row.state.is).toBe('open')
  expect(cursorLine(screen, next)).toContain(row.title)
})

test('after the replies to two presses, the row handed off reads Still open, the explained row reads its result, and the sample’s own hand-off keeps waiting', async () => {
  const demo = await afterPresses(
    { action: 'type', id: 'd17', text: 'Done in both.' },
    { action: 'explain', id: 'd11' },
  )
  const out = text(await demo.advance(), INITIAL_UI)
  expect(out).toMatch(/Calibrate eye tracking for the new lenses\s+Still open/)
  expect(out).toMatch(/Dismiss a glance with a pinch, or a flick of the wrist\?\s+✓ Explained/)
  expect(out).toMatch(/✓  Run the gesture tests and send back the failures\s+Run gesture tests/)
  expect(out).toContain('Asks 9')
})

function handedOffScreen() {
  const base = screenOf()
  const row = firstQuestion(base)
  const handedOff: RowView = {
    ...row,
    state: { is: 'handedOff' },
    feedback: { is: 'queued', label: '↳ Queued: go with B', at: NOW },
  }
  const questions = base.view.needsYou.questions.map(r => (r.id === row.id ? handedOff : r))

  return { row, screen: { ...base, view: { ...base.view, needsYou: { ...base.view.needsYou, questions } } } }
}

test('a queued reply shows below its buttons', () => {
  const { row, screen } = handedOffScreen()
  const lines = text(screen, { ...onRow(row), handOffOpened: { tab: 'needsYou', id: row.id } }).split('\n')
  const status = lines.findIndex(l => l.includes('↳ Queued: go with B'))
  expect(lines[status]).toMatch(/^[ │]*↳ Queued: go with B/)
  const buttons = lines.findLastIndex(l => /\b\w (Reply|Explain|Dismiss)\b/.test(l))
  expect(buttons).toBeGreaterThan(-1)
  expect(status).toBeGreaterThan(buttons)
})

test('Enter and z open a collapsed handed-off row without saving a collapse', () => {
  const { row, screen } = handedOffScreen()
  expect(text(screen, onRow(row))).not.toContain('t Reply')
  for (const key of ['enter', 'z']) {
    const opened = keyed(screen, onRow(row), key)
    expect(opened.commands.filter(c => c.kind === 'save-collapse')).toEqual([])
    expect(text(screen, opened.ui)).toContain('t Reply')
  }
})

test('an opened handed-off row draws its options, so Enter answers with the option it shows focused', () => {
  const { row, screen } = handedOffScreen()
  const rec = row.item?.rec
  if (!rec) throw new Error('the first question has no recommended option')
  const opened = { ...onRow(row), handOffOpened: { tab: 'needsYou' as const, id: row.id } }
  expect(text(screen, opened)).toContain(rec)
  const answered = keyed(screen, opened, 'enter')
  expect(answered.commands.find(c => c.kind === 'press')).toMatchObject({ press: { action: 'answer', option: rec } })
})

async function afterReply() {
  const row = firstQuestion(screenOf())
  const demo = await afterPresses({ action: 'type', id: row.id, text: 'go with B' })

  return { row, screen: await demo.screen() }
}

test('a reply shows Cancel and selects the next waiting row', async () => {
  const { row, screen } = await afterReply()
  const lines = text(screen, onRow(row)).split('\n')
  const at = lines.findIndex(l => l.includes(row.title))
  expect(at).toBeGreaterThanOrEqual(0)
  expect(lines[at + 1]).toMatch(/^ │ +u Cancel *$/)

  const read = {
    type: 'read',
    host: { isFetchingPrs: false, hasAsksBlocker: false, lastTypedMessageAt: null },
  } as const
  const before = applyEvents(screenOf(), onRow(row), [read], NOW).ui
  const moved = applyEvents(screen, before, [read], NOW).ui
  const next = waiting(screen, cursorOf(moved))
  expect(next.id).not.toBe(row.id)
  expect(next.state.is).toBe('open')
})

test('Enter opens a folded row again, and moving off it folds it', () => {
  const { row, screen } = handedOffScreen()
  expect(keyed(screen, onRow(row), 'b', NOW).press).toBeUndefined()
  const opened = keys(screen, onRow(row), 'enter')
  expect(text(screen, opened)).toContain('t Reply')
  expect(keys(screen, opened, 'down', 'up').opened).toBeNull()
  expect(text(screen, keys(screen, opened, 'down', 'up'))).not.toContain('t Reply')
})

test('a dismissed PR shows its label dim, as a dismissed row does, with Undo, and u returns pr-undo', async () => {
  const demo = await afterPresses({ action: 'pr-dismiss', ref: 'acme/visor#29' })
  const screen = await demo.screen()
  const ui = { ...INITIAL_UI, tab: 'prs' as const }
  expect(text(screen, ui)).toMatch(/#29 Show the battery level as a glance  ✕ Dismissed *\n +u Undo *$/m)
  expect(drawn(screen, ui).join('\n')).toContain(`${ESC}2mDismissed${ESC}22m`)
  expect(keyed(screen, ui, 'u', NOW).press).toEqual({ action: 'pr-undo', ref: 'acme/visor#29' })
})

test('a failed send shows why and offers Try again first', () => {
  const state = demoState(NOW)
  state.ledger = {
    ...state.ledger,
    items: state.ledger.items.map(i => (i.id === 'd11' ? { ...i, id: 'i11' } : i)),
  }
  state.lastActions.i11 = {
    kind: 'talk',
    action: 'explain',
    text: 'Explain',
    at: NOW,
    delivery: { state: 'failed', reason: 'omp is busy' },
  }
  const screen = { ...screenOf(), view: sessionView(state, NOW, SETTLED_MS) }
  const row = waiting(screen, 'i11')
  expect(text(screen, onRow(row))).toContain('Not sent: omp is busy')
  expect(text(screen, onRow(row))).toContain('Try again')
})

function readyScreen(ref: string, fetchedAt: number) {
  const state = demoState(NOW)
  const view = state.prViews.views[ref]
  if (!view) throw new Error(`the demo has no ${ref}`)
  state.prViews.views[ref] = {
    ...view,
    mergeable: 'MERGEABLE',
    reviewDecision: 'APPROVED',
    checks: [{ name: 'test', bucket: 'pass', url: null }],
    threads: [],
    fetchedAt,
  }

  return screenOf({ view: sessionView(state, NOW, SETTLED_MS, NO_HOLDS) })
}

const settledPress = (screen: PanelScreen, ui: PanelUi) =>
  applyEvents(
    screen,
    ui,
    [{ type: 'press-settled', pressId: 1, outcome: { error: null, note: null, isUnconfirmed: false } }],
    NOW,
  ).ui

test('Enter on a ready PR’s Open PR keeps the focus there, so a second Enter opens the page again instead of merging', () => {
  const ref = 'acme/visor#31'
  const screen = readyScreen(ref, NOW)
  const onBlock = withCursorOn({ ...INITIAL_UI, tab: 'prs' }, prMarkId(ref))
  expect(keyed(screen, onBlock, 'enter', NOW).press).toEqual({ action: 'pr-merge', ref })
  const opened = keyed(screen, keyed(screen, onBlock, 'right', NOW).ui, 'enter', NOW)
  expect(opened.press).toEqual({ action: 'pr-open', ref })
  expect(keyed(screen, settledPress(screen, opened.ui), 'enter', NOW + PRESS_GUARD_MS).press).toEqual({
    action: 'pr-open',
    ref,
  })
})

test('the focus stays on Open PR when the read after its press puts Merge before it', () => {
  const ref = 'acme/visor#31'
  const stale = readyScreen(ref, NOW - 24 * 60 * 60_000)
  const onBlock = withCursorOn({ ...INITIAL_UI, tab: 'prs' }, prMarkId(ref))
  const opened = keyed(stale, onBlock, 'enter', NOW)
  expect(opened.press).toEqual({ action: 'pr-open', ref })
  const fresh = readyScreen(ref, NOW)
  expect(keyed(fresh, settledPress(fresh, opened.ui), 'enter', NOW + PRESS_GUARD_MS).press).toEqual({
    action: 'pr-open',
    ref,
  })
})
