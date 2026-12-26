import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { pressOn } from '../core/runtime/session-presses'
import { demoSession } from '../core/view/demo'
import { prMarkId, prRowWaits } from '../core/view/pr-rows'
import type { SessionView } from '../core/view/session-view'
import { FOLD_QUIET_MS, NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import { reduceUi } from '../core/view/ui-controller'
import { openRowOf, selectedOf } from '../core/view/ui-controller-selection'
import { freshUi } from '../core/view/ui-controller-types'
import type { LastAction } from '../types'
import {
  closedByAgent,
  FACTS,
  finding,
  kinds,
  LOOK,
  openOn,
  question,
  read,
  send,
  sessionWith,
  T0,
  viewOf,
  withFindings,
  withItems,
} from './ui-controller-helpers'

test('opening on another tab moves to Asks while a question waits there', () => {
  const s = sessionWith({ items: [question('i1')], findings: [finding('f1')] })
  const run = openOn(s, T0, 'findings')
  expect(run.ui.tab).toBe('needsYou')
  expect(run.commands).toContainEqual({ kind: 'tab-shown', tab: 'needsYou', startsOver: true })
  expect(run.ui.isOpening).toBe(false)
})

test('opening on an empty Asks tab moves to Finds when a finding is open there', () => {
  const run = openOn(sessionWith({ findings: [finding('f1')] }))
  expect(run.ui.tab).toBe('findings')
  expect(kinds(run.commands)).toContain('tab-shown')
})

test('opening with nothing open anywhere stays on the tab it opened on and sends no move', () => {
  const run = openOn(sessionWith({}), T0, 'findings')
  expect(run.ui.tab).toBe('findings')
  expect(kinds(run.commands)).not.toContain('tab-shown')
})

test('opening on the Status page or with Help shown makes no move', () => {
  const s = sessionWith({ items: [question('i1')] })
  expect(openOn(s, T0, 'overview').ui.tab).toBe('overview')
  const helped = send(freshUi(LOOK, 'findings'), s, { type: 'show-help', isShown: true }, T0)
  const opened = send(helped.ui, s, { type: 'opened' }, T0)
  expect(read(opened.ui, s, T0).ui.tab).toBe('findings')
})

test('a look that opens on its Status page with no tab of its own moves to Asks only while a question waits there', () => {
  const asked = sessionWith({ items: [question('i1')], findings: [finding('f1')] })
  const first = (s: typeof asked) => {
    const opened = send(freshUi(LOOK, 'overview'), s, { type: 'opened', isFirst: true }, T0)
    return read(opened.ui, s, T0)
  }
  expect(first(asked).ui.tab).toBe('needsYou')
  expect(first(asked).commands).toContainEqual({ kind: 'tab-shown', tab: 'needsYou', startsOver: true })
  expect(first(sessionWith({ findings: [finding('f1')] })).ui.tab).toBe('overview')
  expect(first(asked).ui.isFirstOpen).toBe(false)
  const again = send(first(sessionWith({})).ui, asked, { type: 'visible', isVisible: false }, T0 + 10)
  const shown = send(again.ui, asked, { type: 'visible', isVisible: true }, T0 + 20)
  expect(read(shown.ui, asked, T0 + 20).ui.tab).toBe('overview')
})

test('a row that arrives on another tab is followed only when it arrives while the shown tab draws nothing, settled rows included', () => {
  const s = sessionWith({ findings: [finding('f1')] })
  const start = openOn(s, T0, 'findings')
  const quiet = T0 + FOLD_QUIET_MS + 1
  const closed = closedByAgent(s, 'f1', quiet)
  const arrived = withItems(closed, [question('i1')])
  const settling = read(read(start.ui, closed, quiet).ui, arrived, quiet + 10)
  expect(settling.ui.tab).toBe('findings')
  const folded = read(read(start.ui, closed, quiet).ui, closed, quiet + 2 * SETTLED_MS)
  const run = read(folded.ui, arrived, quiet + 2 * SETTLED_MS + 10)
  expect(run.ui.tab).toBe('needsYou')
  expect(run.commands).toContainEqual({ kind: 'tab-shown', tab: 'needsYou', startsOver: true })
})

test('an arrival waits while the list is in use and is followed once the list has been quiet for FOLD_QUIET_MS', () => {
  const empty = sessionWith({})
  const start = openOn(empty, T0, 'findings')
  const used = send(start.ui, empty, { type: 'list-input' }, T0 + 100)
  const arrived = sessionWith({ items: [question('i1')] })
  const held = read(used.ui, arrived, T0 + 200)
  expect(held.ui.tab).toBe('findings')
  expect(held.nextWakeAt).toBe(T0 + 100 + FOLD_QUIET_MS)
  const early = send(held.ui, arrived, { type: 'tick' }, T0 + 100 + FOLD_QUIET_MS - 1)
  expect(early.ui.tab).toBe('findings')
  const due = send(early.ui, arrived, { type: 'tick' }, T0 + 100 + FOLD_QUIET_MS)
  expect(due.ui.tab).toBe('needsYou')
})

test('a held arrival is followed on the first event after the list goes quiet, not only on a tick', () => {
  const empty = sessionWith({})
  const start = openOn(empty, T0, 'needsYou')
  const used = send(start.ui, empty, { type: 'list-input' }, T0 + 100)
  const arrived = sessionWith({ findings: [finding('f1')] })
  const held = read(used.ui, arrived, T0 + 200)
  expect(held.ui.tab).toBe('needsYou')
  const late = send(held.ui, arrived, { type: 'visible', isVisible: true }, T0 + 500 + FOLD_QUIET_MS)
  expect(late.ui.tab).toBe('findings')
})

test('a held arrival that stopped waiting before the list went quiet is not followed', () => {
  const empty = sessionWith({})
  const start = openOn(empty, T0, 'findings')
  const used = send(start.ui, empty, { type: 'list-input' }, T0 + 100)
  const arrived = sessionWith({ items: [question('i1')] })
  const held = read(used.ui, arrived, T0 + 200)
  const gone = closedByAgent(arrived, 'i1', T0 + 300)
  const due = send(held.ui, gone, { type: 'tick' }, T0 + 100 + FOLD_QUIET_MS)
  expect(due.ui.tab).toBe('findings')
  expect(read(due.ui, withItems(gone, [question('i2')]), T0 + 200 + FOLD_QUIET_MS).ui.tab).toBe('needsYou')
})

test('an arrival is not followed while the shown tab still lists an open row', () => {
  const s = sessionWith({ findings: [finding('f1')] })
  const start = openOn(s, T0, 'findings')
  const run = read(start.ui, withItems(s, [question('i1')]), T0 + FOLD_QUIET_MS + 1)
  expect(run.ui.tab).toBe('findings')
})

test('a page shown again moves to Asks when a question waits and keeps what it recorded', () => {
  const s = sessionWith({ findings: [finding('f1')] })
  const start = openOn(s, T0, 'findings')
  const hidden = send(start.ui, s, { type: 'visible', isVisible: false }, T0 + 10)
  const asked = withItems(s, [question('i1')])
  const whileHidden = read(hidden.ui, asked, T0 + 20)
  expect(whileHidden.ui.tab).toBe('findings')
  const shown = send(whileHidden.ui, asked, { type: 'visible', isVisible: true }, T0 + 30)
  const run = read(shown.ui, asked, T0 + 30)
  expect(run.ui.tab).toBe('needsYou')
  expect(run.ui.shownSince).toBe(T0 + 30)
  expect(run.ui.rowsSeen.needsYou).toEqual(['i1'])
  expect(run.ui.opensOnAsks).toBe(false)
})

test('a row recorded while the page is hidden starts its new-row tint when the page shows', () => {
  const s = sessionWith({ findings: [finding('f1')] })
  const start = openOn(s, T0, 'findings')
  const hidden = send(start.ui, s, { type: 'visible', isVisible: false }, T0 + 10)
  const arrived = withFindings(s, [finding('f1'), finding('f2')])
  const run = read(hidden.ui, arrived, T0 + 20)
  expect(run.ui.newRows.f2?.shownAt).toBeNull()
  const shown = send(run.ui, arrived, { type: 'visible', isVisible: true }, T0 + 60_000)
  expect(shown.ui.newRows.f2?.shownAt).toBe(T0 + 60_000)
  const shownRun = read(start.ui, withFindings(s, [finding('f1'), finding('f2')]), T0 + 20)
  expect(shownRun.ui.newRows.f2?.shownAt).toBe(T0 + 20)
})

const outOfSight = {
  'the page is hidden': [
    { type: 'visible', isVisible: false },
    { type: 'visible', isVisible: true },
  ],
  'Help shows': [
    { type: 'show-help', isShown: true },
    { type: 'show-help', isShown: false },
  ],
} as const

for (const [when, [away, back]] of Object.entries(outOfSight)) {
  test(`a row closed while ${when} is folded and untinted at once after, and one closed since stays a while`, () => {
    const s = sessionWith({ items: [question('i1'), question('i2')] })
    const isWaiting = (run: ReturnType<typeof send>, session: typeof s, id: string, now: number) =>
      viewOf(session, run.ui, now).needsYou.questions.some(r => r.id === id)
    const left = send(openOn(s).ui, s, away, T0 + 10)
    const one = closedByAgent(s, 'i1', T0 + 100)
    const returned = read(send(read(left.ui, one, T0 + 100).ui, one, back, T0 + 200).ui, one, T0 + 210)
    expect([isWaiting(returned, one, 'i1', T0 + 210), Object.keys(returned.ui.closedSeen)]).toEqual([false, []])
    const both = closedByAgent(one, 'i2', T0 + 300)
    expect(isWaiting(read(returned.ui, both, T0 + 310), both, 'i2', T0 + 310)).toBe(true)
  })
}

for (const [when, [away, back]] of Object.entries(outOfSight)) {
  test(`an answer pressed in another client while ${when} starts its title tint once, on the return`, () => {
    const s = sessionWith({ items: [{ ...question('i1'), options: ['Yes', 'No'] }] })
    const placing = { settleWindowMs: SETTLED_MS, holds: { ...NO_HOLDS, shownSince: T0 } }
    const compare = { comparePage: '', compareInBackground: false }
    const pressed = pressOn(s, { id: 'i1', action: 'answer', option: 'Yes' }, T0 + 100, placing, compare)
    if ('stale' in pressed) throw new Error('the answer did not apply')
    const answered = { ...s, ledger: pressed.ledger, lastActions: pressed.lasts }
    const during = read(send(openOn(s).ui, s, away, T0 + 10).ui, answered, T0 + 200)
    const returned = send(during.ui, answered, back, T0 + 600)
    const reread = read(returned.ui, answered, T0 + 2_000)
    const tints = [during, returned, reread].map(run => Object.values(run.ui.closedSeen))
    expect(tints).toEqual([[], [T0 + 600], [T0 + 600]])
  })
}

for (const [when, [away, back]] of Object.entries(outOfSight)) {
  test(`a row closed in sight keeps its place while ${when} for a moment, however often that happens`, () => {
    const s = sessionWith({ items: [question('i1'), question('i2'), question('i3')] })
    const start = openOn(s)
    const seen = closedByAgent(s, 'i1', T0 + 10)
    const trip = (ui: typeof start.ui, session: typeof s, at: number) =>
      read(send(read(send(ui, session, away, at).ui, session, at + 6).ui, session, back, at + 10).ui, session, at + 11)
    const once = trip(read(start.ui, seen, T0 + 11).ui, closedByAgent(seen, 'i2', T0 + 25), T0 + 20)
    const both = closedByAgent(closedByAgent(seen, 'i2', T0 + 25), 'i3', T0 + 45)
    const twice = trip(once.ui, both, T0 + 40)
    const listed = (ui: typeof start.ui, now: number) => viewOf(both, ui, now).needsYou.questions.map(r => r.id)
    expect(listed(twice.ui, T0 + 60)).toEqual(['i1'])
    let { ui } = twice
    for (let at = T0 + 100; at < T0 + 1_000; at += 50) ui = trip(ui, both, at).ui
    expect(listed(ui, T0 + 1_000)).toEqual([])
    expect(ui.timesAway.length).toBeLessThan(10)
  })
}

for (const [when, [away, back]] of Object.entries(outOfSight)) {
  test(`a press that finishes while ${when} is tinted once the list is back in sight`, () => {
    const s = sessionWith({ findings: [finding('f1')] })
    const pressed: LastAction = { kind: 'talk', action: 'explain', text: 'Explain', at: T0 + 5, turnsStarted: 0 }
    const waiting = { ...s, lastActions: { f1: pressed } }
    const left = send(read(openOn(s, T0, 'findings').ui, waiting, T0 + 10).ui, waiting, away, T0 + 20)
    const done = {
      ...waiting,
      lastActions: { f1: { ...pressed, repliedAt: T0 + 50_000 } },
      presence: { ...s.presence, turnsStarted: 1, turnsApplied: 1 },
    }
    const during = read(left.ui, done, T0 + 60_000)
    const returned = read(send(during.ui, done, back, T0 + 120_000).ui, done, T0 + 120_001)
    expect([Object.keys(during.ui.closedSeen), Object.values(returned.ui.closedSeen)]).toEqual([[], [T0 + 120_001]])
  })
}

test('a row recorded while Help shows starts its new-row tint when Help closes', () => {
  const s = sessionWith({ findings: [finding('f1')] })
  const arrived = withFindings(s, [finding('f1'), finding('f2')])
  const help = send(openOn(s, T0, 'findings').ui, s, { type: 'show-help', isShown: true }, T0 + 10)
  const run = read(help.ui, arrived, T0 + 20)
  expect(run.ui.newRows.f2?.shownAt).toBeNull()
  const closedHelp = send(run.ui, arrived, { type: 'show-help', isShown: false }, T0 + 5000)
  expect(closedHelp.ui.newRows.f2?.shownAt).toBe(T0 + 5000)
})

test('the person switching tabs keeps that tab’s cursor and place and closes Help', () => {
  const s = sessionWith({ items: [question('i1'), question('i2')], findings: [finding('f1')] })
  const start = openOn(s)
  const picked = send(start.ui, s, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const away = send(picked.ui, s, { type: 'show-tab', tab: 'findings' }, T0 + 20)
  const helped = send(away.ui, s, { type: 'show-help', isShown: true }, T0 + 30)
  const back = send(helped.ui, s, { type: 'show-tab', tab: 'needsYou' }, T0 + 40)
  expect(back.ui.selection.needsYou.id).toBe('i2')
  expect(back.ui.isHelpShown).toBe(false)
  expect(back.commands).toEqual([{ kind: 'tab-shown', tab: 'needsYou', startsOver: false }])
})

test('following an arrival starts the target tab’s cursor and scroll over', () => {
  const s = sessionWith({ items: [question('i1'), question('i2')] })
  const start = openOn(s)
  const picked = send(start.ui, s, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const away = send(picked.ui, s, { type: 'show-tab', tab: 'findings' }, T0 + 20)
  const run = read(away.ui, withItems(s, [question('i1'), question('i2'), question('i3')]), T0 + 20 + FOLD_QUIET_MS)
  expect(run.ui.tab).toBe('needsYou')
  expect(run.ui.selection.needsYou.id).toBe(null)
  expect(run.commands).toContainEqual({ kind: 'tab-shown', tab: 'needsYou', startsOver: true })
})

test('switching the demo on or off starts the look over as it opens and keeps drafts and folds', () => {
  const s = sessionWith({ items: [question('i1')] })
  const start = openOn(s)
  const drafted = send(start.ui, s, { type: 'edit-draft', id: 'i1', text: 'Maybe' }, T0 + 10)
  const folded = send(drafted.ui, s, { type: 'status-fold', id: 'more-open-work', isOpen: true }, T0 + 20)
  const reset = send(folded.ui, s, { type: 'reset' }, T0 + 30)
  expect(reset.ui.drafts.i1?.text).toBe('Maybe')
  expect(reset.ui.statusUnfolded).toEqual(['more-open-work'])
  expect(reset.ui.isOpening).toBe(true)
  expect(reset.ui.shownSince).toBe(T0 + 30)
  expect(reset.ui.rowsSeen).toEqual({})
})

test('a closed look keeps no held arrivals and makes no move on a read', () => {
  const empty = sessionWith({})
  const start = openOn(empty, T0, 'findings')
  const closed = send(start.ui, empty, { type: 'closed' }, T0 + 10)
  expect(closed.ui.shownSince).toBe(null)
  const run = send(closed.ui, sessionWith({ items: [question('i1')] }), { type: 'read', host: FACTS }, T0 + 20)
  expect(run.ui.tab).toBe('findings')
})

test('a PR listed while PRs load is not new, and its waiting thread is followed once they have loaded', () => {
  const empty = sessionWith({})
  const start = openOn(empty)
  const base = viewOf(empty, start.ui, T0 + 10)
  const pr = {
    ref: 'a/b#1',
    number: 1,
    title: 'Fix it',
    url: 'https://github.com/a/b/pull/1',
    isDraft: false,
    state: 'OPEN',
    base: 'main',
    mergeable: 'MERGEABLE',
    reviewDecision: '',
    checks: [],
    threads: [
      {
        id: 't1',
        author: 'reviewer',
        reply: null,
        isWaiting: true,
        isOutdated: false,
        isLinesChanged: false,
        path: 'a.ts',
        line: 1,
        body: 'Rename this',
        url: 'https://github.com/a/b/pull/1#t1',
        at: 5,
      },
    ],
    isYours: true,
    wasSeenOpen: true,
    error: null,
  }
  const withPr: SessionView = {
    ...base,
    prs: { ...base.prs, drawn: [{ pr, state: { is: 'open' }, isRanked: false }] },
  }
  const loading = reduceUi(start.ui, withPr, { type: 'read', host: { ...FACTS, isFetchingPrs: true } }, T0 + 10)
  expect(loading.ui.tab).toBe('needsYou')
  expect(loading.ui.newRows).toEqual({})
  const loaded = reduceUi(loading.ui, withPr, { type: 'read', host: FACTS }, T0 + 20)
  expect(loaded.ui.tab).toBe('prs')
  expect(loaded.commands).toContainEqual({ kind: 'tab-shown', tab: 'prs', startsOver: true })
})

test('showing an ask from another tab keeps the Asks tab’s place and reveals the ask', () => {
  const s = sessionWith({ items: [question('i1'), question('i2')], findings: [finding('f1')] })
  const start = openOn(s)
  const away = send(start.ui, s, { type: 'show-tab', tab: 'findings' }, T0 + 10)
  const asked = send(away.ui, s, { type: 'show-row', tab: 'needsYou', id: 'i2', by: 'click' }, T0 + 20)
  expect(asked.ui.tab).toBe('needsYou')
  expect(asked.commands).toContainEqual({ kind: 'tab-shown', tab: 'needsYou', startsOver: false })
  expect(asked.commands).toContainEqual({ kind: 'reveal', tab: 'needsYou', id: 'i2', closedId: null })
})

test('showing a finding from the Status opens it on the Finds tab and reveals it', () => {
  const s = sessionWith({ items: [question('i1')], findings: [finding('f1'), finding('f2')] })
  const start = openOn(s)
  const shown = send(start.ui, s, { type: 'show-row', tab: 'findings', id: 'f2', by: 'click' }, T0 + 10)
  expect(shown.ui.tab).toBe('findings')
  expect(shown.commands).toContainEqual({ kind: 'reveal', tab: 'findings', id: 'f2', closedId: null })
})

test('showing a finding the person collapsed opens it', () => {
  const s = sessionWith({ findings: [finding('f1'), finding('f2')] })
  const start = openOn(s, T0, 'findings')
  const picked = send(start.ui, s, { type: 'select', tab: 'findings', id: 'f2', by: 'key' }, T0 + 10)
  const collapsed = send(picked.ui, s, { type: 'collapse', id: 'f2', isCollapsed: true }, T0 + 20)
  expect(openRowOf(collapsed.ui, viewOf(s, collapsed.ui, T0 + 20), 'findings')).toBe(null)
  const away = send(collapsed.ui, s, { type: 'show-tab', tab: 'overview' }, T0 + 30)
  const shown = send(away.ui, s, { type: 'show-row', tab: 'findings', id: 'f2', by: 'click' }, T0 + 40)
  expect(openRowOf(shown.ui, viewOf(s, shown.ui, T0 + 40), 'findings')).toBe('f2')
})

test('from a PR the Status opened, j goes to its first row or the next one below it, and k to the row above it', () => {
  const s = demoSession(T0, 'Claude')
  const drawnPr = viewOf(s, freshUi(LOOK, 'prs'), T0).prs.drawn.find(d => d.pr.ref === 'acme/visor#31')
  if (!drawnPr) throw new Error('the demo draws no PR #31')
  const { pr } = drawnPr
  const copyOf = (number: number, isBlocked: boolean) => ({
    ...drawnPr,
    pr: {
      ...pr,
      ref: `acme/visor#${number}`,
      number,
      checks: [],
      threads: isBlocked ? pr.threads.map(t => ({ ...t, id: `${t.id}-${number}` })) : [],
    },
  })
  const base = viewOf(s, freshUi(LOOK, 'prs'), T0)
  const drawn = [copyOf(40, true), copyOf(41, false), copyOf(42, true)]
  const view: SessionView = { ...base, prs: { ...base.prs, drawn } }
  const idsOf = (d: (typeof drawn)[number]) => prRowWaits([d.pr], view.lastActions).map(r => r.id)
  const [above, none, below] = drawn.map(idsOf)
  const ids = drawn.flatMap(idsOf)
  expect(none).toEqual([])
  const stepped = (number: number, by: 1 | -1) => {
    const id = prMarkId(`acme/visor#${number}`)
    const shown = reduceUi(freshUi(LOOK, 'overview'), view, { type: 'show-row', tab: 'prs', id, by: 'key' }, T0 + 10)

    return selectedOf(reduceUi(shown.ui, view, { type: 'step', by, ids }, T0 + 20).ui, view, 'prs')
  }
  expect([stepped(42, 1), stepped(42, -1)]).toEqual([below?.[0], above?.at(-1)])
  expect([stepped(41, 1), stepped(41, -1)]).toEqual([below?.[0], above?.at(-1)])
  expect([stepped(40, 1), stepped(40, -1)]).toEqual([above?.[0], below?.at(-1)])
})
