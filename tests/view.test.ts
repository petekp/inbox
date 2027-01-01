import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { actionLines, answersFitLine, drawnLists, rowKeyPlan, steppedIndex } from '../core/view/action-plan'
import { tabUndos } from '../core/view/shown-undos'
import { demoSession } from '../core/view/demo'
import { emptySession } from '../core/view/session-files'
import { closeItem } from '../core/domain/ledger-close'
import { sessionView } from '../core/view/session-view'
import { applyPrPress, checkActions } from '../core/view/pr-tab'
import { footerError, inboxView, perTurnStatus } from '../core/view/view'
import { NO_SESSION_PRS } from '../core/domain/help-steps'
import { deliveryLabel, outcomeLabel, responseLabel, rowMark, settledLabel } from '../core/view/rows'
import { allRows } from '../core/view/rows'
import type { RowView } from '../core/view/rows'
import { cellWidth } from '../core/domain/text'
import { FOLD_QUIET_MS, SETTLED_MS, isSettledInPlace, nextFoldAt, withListInput } from '../core/view/timing'
import type { ListInput, Placing } from '../core/view/timing'
import type { Item } from '../types'

const OSC_52 = '\x1b]52;c;aGk=\x07'

test('the shared view draws an ask, an answer and a PR title without their escapes, and the stored text and the answer’s press keep them', () => {
  const s = demoSession(AT, 'Claude')
  const option = 'Pi\x1b[1mnch\x1b[0m'
  const ref = 'acme/visor#31'
  const pr = s.prViews.views[ref]
  if (!pr) throw new Error('the demo has no PR acme/visor#31')
  const tainted = {
    ...s,
    ledger: {
      ...s.ledger,
      items: s.ledger.items.map(i =>
        i.id === 'd11' ? { ...i, ask: `Pinch \x1b[2Jor flick?${OSC_52}`, options: [option, 'Flick'] } : i,
      ),
    },
    prViews: { ...s.prViews, views: { ...s.prViews.views, [ref]: { ...pr, title: `Add pinch${OSC_52}` } } },
  }
  const stored = structuredClone(tainted)
  const view = sessionView(tainted, AT, SETTLED_MS)
  const row = allRows(view).find(r => r.id === 'd11')
  const answer = row?.actions.find(a => a.press.action === 'answer')

  expect(row?.title).toBe('Pinch or flick?')
  expect(answer?.label).toBe('Pinch')
  expect(answer?.press).toEqual({ action: 'answer', id: 'd11', option })
  expect(view.prs.drawn.find(d => d.pr.ref === ref)?.pr.title).toBe('Add pinch')
  expect(tainted).toEqual(stored)
})

test('a closed row shows a long outcome cut at a word with an ellipsis, and a short one whole', () => {
  const typed =
    'Use the staging box for the first week, then move the whole queue over once the backfill has caught up and the alerts stay quiet for two days'
  const label = outcomeLabel({ outcome: typed })

  expect(label.endsWith('…')).toBe(true)
  expect(label.length).toBeLessThanOrEqual(120)
  expect(typed.startsWith(label.slice(0, -1))).toBe(true)
  expect(typed.charAt(label.length - 1)).toBe(' ')
  expect(outcomeLabel({ outcome: 'only the old entries' })).toBe('Only the old entries')
})

test('a failing check whose name holds escapes draws without them, and the Fix press a look builds from it reaches the saved check', () => {
  const s = demoSession(AT, 'Claude')
  const ref = 'acme/visor#31'
  const pr = s.prViews.views[ref]
  if (!pr) throw new Error('the demo has no PR acme/visor#31')
  const checks = pr.checks.map(c => (c.name === 'unit tests' ? { ...c, name: `unit \x1b[31mtests${OSC_52}` } : c))
  const tainted = { ...s, prViews: { ...s.prViews, views: { ...s.prViews.views, [ref]: { ...pr, checks } } } }
  const view = sessionView(tainted, AT, SETTLED_MS)
  const drawn = view.prs.drawn.find(d => d.pr.ref === ref)?.pr
  const check = drawn?.checks.find(c => c.name === 'unit tests')
  if (!drawn || !check) throw new Error('the view draws no check named unit tests')
  const presses = { lastActions: tainted.lastActions, turns: view.turns, now: AT }
  const fix = checkActions(drawn, check, presses).actions.find(a => a.press.action === 'check-fix')
  if (!fix || fix.press.action === 'undo') throw new Error('the check has no Fix press')
  const result = applyPrPress(tainted.ledger, tainted.prViews, tainted.lastActions, fix.press, {
    now: AT,
    turnsStarted: 0,
    holdMs: SETTLED_MS,
  })

  expect(result).not.toEqual({ stale: true })
})

test('a row’s follow-ups stay on its buttons’ last line only when all of them fit there, and otherwise start the next line together', async () => {
  const spacing = { gap: 1, separator: 0 }
  expect(actionLines([4, 4], [3, 3], { ...spacing, width: 20 })).toEqual({
    lines: [[0, 1, 2, 3]],
    isFollowUpLineNew: false,
  })
  expect(actionLines([4, 4], [3, 3], { ...spacing, width: 14 })).toEqual({
    lines: [
      [0, 1],
      [2, 3],
    ],
    isFollowUpLineNew: true,
  })
  expect(actionLines([4, 4], [3, 3], { ...spacing, width: 5 })).toEqual({
    lines: [[0], [1], [2], [3]],
    isFollowUpLineNew: true,
  })
  expect(actionLines([6, 6], [1, 1], { ...spacing, width: 10 })).toEqual({
    lines: [[0], [1, 2, 3]],
    isFollowUpLineNew: false,
  })
  expect(actionLines([6, 6], [1, 1], { ...spacing, separator: 1, width: 10 })).toEqual({
    lines: [[0], [1], [2, 3]],
    isFollowUpLineNew: true,
  })
  expect(actionLines([], [3, 3], { ...spacing, width: 5 })).toEqual({ lines: [[0], [1]], isFollowUpLineNew: false })
})

const AT = 1_000_000
const settled = { at: AT, offersUndo: false, delivery: null } as const
const placing = (now: number, more: Partial<Placing> = {}): Placing => ({
  shownSince: AT - 1,
  lastTypedMessageAt: null,
  listInput: null,
  now,
  settleWindowMs: SETTLED_MS,
  pressOutSince: null,
  ...more,
})

test('a settled row stays in place for the settle window, then folds, and showing the tab again folds it at once', () => {
  expect(isSettledInPlace(settled, placing(AT + SETTLED_MS - 1))).toBe(true)
  expect(isSettledInPlace(settled, placing(AT + SETTLED_MS))).toBe(false)
  expect(isSettledInPlace(settled, placing(AT + 1, { shownSince: AT + 1 }))).toBe(false)
})

test('a row that comes due while the person keeps using the list waits until they stop, and input that starts after it folded does not bring it back', () => {
  const due = AT + SETTLED_MS
  const run = [due - 600, due - 100, due + 700].reduce<ListInput | null>((input, at) => withListInput(input, at), null)
  expect(isSettledInPlace(settled, placing(due + 1000, { listInput: run }))).toBe(true)
  expect(isSettledInPlace(settled, placing(due + 700 + FOLD_QUIET_MS, { listInput: run }))).toBe(false)
  const later = withListInput(withListInput(null, due - 600), due + FOLD_QUIET_MS)
  expect(isSettledInPlace(settled, placing(due + FOLD_QUIET_MS + 1, { listInput: later }))).toBe(false)
})

test('a row whose message is on its way stays past the settle window, an unconfirmed one folds then, and a message typed since folds a row that never offered Undo before the window', () => {
  expect(isSettledInPlace({ ...settled, delivery: 'queued' }, placing(AT + 10 * SETTLED_MS))).toBe(true)
  expect(isSettledInPlace({ ...settled, delivery: 'held' }, placing(AT + SETTLED_MS))).toBe(true)
  expect(isSettledInPlace({ ...settled, delivery: 'unconfirmed' }, placing(AT + SETTLED_MS))).toBe(false)
  expect(isSettledInPlace(settled, placing(AT + 20, { lastTypedMessageAt: AT + 10 }))).toBe(false)
  expect(isSettledInPlace({ ...settled, offersUndo: true }, placing(AT + 20, { lastTypedMessageAt: AT + 10 }))).toBe(
    true,
  )
})

test('the next fold time is a row’s due time, then the end of the person’s use of the list, and none for a row whose message is on its way', () => {
  const due = AT + SETTLED_MS
  expect(nextFoldAt([settled], placing(AT))).toBe(due)
  const run = withListInput(null, due - 100)
  expect(nextFoldAt([settled], placing(due + 50, { listInput: run }))).toBe(due - 100 + FOLD_QUIET_MS)
  expect(nextFoldAt([{ ...settled, delivery: 'queued' }], placing(due + 50))).toBeNull()
  expect(nextFoldAt([{ ...settled, delivery: 'held' }], placing(due + 50, { listInput: run }))).toBeNull()
})

test('a press begun before a row came due keeps it in place until the press ends, and a look that still shows a row’s Undo keeps that row', () => {
  const due = AT + SETTLED_MS
  expect(isSettledInPlace(settled, placing(due + 10 * SETTLED_MS, { pressOutSince: due - 1 }))).toBe(true)
  expect(isSettledInPlace(settled, placing(due + 10 * SETTLED_MS, { pressOutSince: due }))).toBe(true)
  expect(isSettledInPlace(settled, placing(due + 10 * SETTLED_MS, { pressOutSince: null }))).toBe(false)
  expect(isSettledInPlace(settled, placing(due + 1, { undoShown: ['i1'] }), 'i1')).toBe(true)
  expect(isSettledInPlace(settled, placing(due + 1, { undoShown: ['i1'] }), 'i2')).toBe(false)
})

test('a Compare press holds the tab’s settled rows in place only until its comparison is reported', () => {
  const s = demoSession(AT, 'Claude')
  const [compared, answered] = s.ledger.items.filter(i => i.kind === 'question')
  if (!compared || !answered) throw new Error('the demo has fewer than two questions')
  const comparedAt = AT + 1000
  const answeredAt = AT + 2000
  const turn = s.presence.turnsStarted
  const pressed = (action: 'compare' | 'answer', text: string, at: number) =>
    ({
      kind: action === 'compare' ? 'talk' : 'mark',
      action,
      text,
      at,
      turnsStarted: turn,
      delivery: { state: 'arrived' },
    }) as const
  const isAnsweredInPlace = (reportedAt: number) => {
    const items = s.ledger.items.map(i => (i.id === compared.id ? { ...i, reportedAt } : i))
    const ledger = closeItem({ ...s.ledger, items }, answered.id, { how: 'answered', outcome: 'Pinch' }, answeredAt)
    const session = {
      ...s,
      ledger,
      presence: { ...s.presence, turnsStarted: turn + 1, turnsApplied: turn + 1 },
      lastActions: {
        ...s.lastActions,
        [compared.id]: pressed('compare', 'Compare', comparedAt),
        [answered.id]: pressed('answer', 'Pinch', answeredAt),
      },
    }
    const holds = { replies: {}, discarded: {}, shownSince: AT, listInput: null }
    const view = sessionView(session, answeredAt + SETTLED_MS + 1, SETTLED_MS, holds)

    return view.needsYou.questions.some(r => r.id === answered.id)
  }

  expect(isAnsweredInPlace(comparedAt - 1)).toBe(true)
  expect(isAnsweredInPlace(comparedAt + 500)).toBe(false)
})

test('a folded row stays folded: a press on another row, a Talk press or list input that begins after it came due does not bring it back', () => {
  const due = AT + SETTLED_MS
  const later = due + 60_000
  expect(isSettledInPlace(settled, placing(later, { pressOutSince: due + 1 }))).toBe(false)
  expect(isSettledInPlace(settled, placing(later, { pressOutSince: later - 100 }))).toBe(false)
  expect(isSettledInPlace(settled, placing(later, { listInput: withListInput(null, later - 100) }))).toBe(false)
  const typedAt = AT + 1000
  const typed = { lastTypedMessageAt: typedAt }
  expect(isSettledInPlace(settled, placing(typedAt + 1, typed))).toBe(false)
  expect(isSettledInPlace(settled, placing(later, { ...typed, pressOutSince: typedAt + 1 }))).toBe(false)
  expect(isSettledInPlace(settled, placing(later, { lastTypedMessageAt: later - 1, pressOutSince: due + 1 }))).toBe(
    false,
  )
})

test('what the person sent reads after an arrow at every step of its way, on one line, and a press reads as its label', () => {
  const words = 'Go with Redis,\n  it survives restarts.\n\nKeep the  old API.'
  const line = 'Go with Redis, it survives restarts. Keep the old API.'
  expect(responseLabel('sending', words)).toBe(`↳ Sending: ${line}`)
  expect(responseLabel('queued', words)).toBe(`↳ Queued: ${line}`)
  expect(responseLabel('unconfirmed', words)).toBe(`↳ Not confirmed: ${line}`)
  expect(responseLabel('arrived', words)).toBe(`↳ ${line}`)

  expect(deliveryLabel('sending', 'Fix')).toBe('Sending: Fix')
  expect(deliveryLabel('queued', 'Fix')).toBe('Queued: Fix')
  expect(deliveryLabel('unconfirmed', 'Fix')).toBe('Not confirmed: Fix')
  expect(deliveryLabel('arrived', 'Fix')).toBe('Fix')
})

test('a settled row reads what the person sent after an arrow, with its message’s step', () => {
  const reply = { label: 'Replied', reply: 'Call it hello' }
  expect(settledLabel({ ...reply, delivery: 'queued' })).toBe('↳ Queued: Call it hello')
  expect(settledLabel({ ...reply, delivery: 'sending' })).toBe('↳ Sending: Call it hello')
  expect(settledLabel({ ...reply, delivery: null })).toBe('↳ Call it hello')
  expect(settledLabel({ label: 'Yes', delivery: 'held', isResponse: true })).toBe('↳ Sending: Yes')
  expect(settledLabel({ label: 'Dismissed', delivery: 'unconfirmed' })).toBe('Not confirmed: Dismissed')
})

const dismissedAt = (at: number, now: number, undoOut: string[]) => {
  const s = demoSession(now, 'Claude')
  const closed = s.ledger.closed.map(c =>
    c.id === 'd8'
      ? {
          ...c,
          at,
          how: 'dismissed' as const,
          outcome: 'dismissed',
          item: { ...s.ledger.items[0]!, id: c.id, ask: c.ask },
        }
      : c,
  )
  const holds = {
    replies: {},
    discarded: {},
    shownSince: at - 1000,
    listInput: { since: at, last: now - 100 },
    undoOut,
  }

  return sessionView({ ...s, ledger: { ...s.ledger, closed } }, now, SETTLED_MS, holds)
}
const undoActionOf = (view: ReturnType<typeof sessionView>) =>
  [...view.needsYou.questions, ...view.needsYou.tasks]
    .find(r => r.id === 'd8')
    ?.actions.find(a => a.press.action === 'undo')

test('a settled row keeps its Undo, drawn out, after Undo ends while its Undo press is out, and loses it when the press ends', () => {
  const at = AT
  expect(undoActionOf(dismissedAt(at, at + 500, []))).toMatchObject({ isOut: false })
  const ended = at + SETTLED_MS + 500
  expect(undoActionOf(dismissedAt(at, ended, []))).toBeUndefined()
  expect(undoActionOf(dismissedAt(at, ended, ['d8']))).toMatchObject({ isOut: true })
  expect(undoActionOf(dismissedAt(at, ended, []))).toBeUndefined()
})

test('the Undo the u key presses is the plan’s, so it follows a kept Undo', () => {
  const view = dismissedAt(AT, AT + SETTLED_MS + 500, ['d8'])
  const lists = drawnLists(
    view,
    () => true,
    r => r,
  )
  expect(tabUndos('needsYou', lists, [], {}, AT)).toEqual([{ press: { action: 'undo', id: 'd8' }, at: AT }])
})

test('in every kind of open row, a primary action is the first action, and a task has none since its steps are shortcuts in no order', async () => {
  const view = sessionView(demoSession(AT, 'Claude'), AT, SETTLED_MS)
  const rows = [...view.needsYou.questions, ...view.needsYou.tasks, ...view.findings.rows]
  const kinds = new Set(rows.map(r => r.type))
  expect([...kinds].sort()).toEqual(['finding', 'question', 'task'])
  for (const row of rows) {
    const primaries = row.actions.filter(a => a.emphasis === 'primary')
    expect(primaries.length <= 1).toBe(true)
    if (primaries.length === 1) expect(row.actions[0]).toBe(primaries[0])
    if (row.type === 'task') expect(primaries).toEqual([])
  }
  expect(rows.some(r => r.actions.some(a => a.emphasis === 'primary'))).toBe(true)
  expect(view.needsYou.tasks.some(r => r.actions.some(a => a.press.action === 'step'))).toBe(true)
})

test('a question offers its answers side by side only when two or more show and none has a note of its own, and they fit only when their widths and gaps fit the room, a wide character taking two cells', () => {
  const view = sessionView(demoSession(AT, 'Claude'), AT, SETTLED_MS)
  const question = (start: string) => view.needsYou.questions.find(r => r.title.startsWith(start))!
  const short = question('Bring a dismissed glance back')
  const described = question('Dismiss a glance with a pinch')
  const firstAnswer = short.actions.find(a => a.press.action === 'answer')
  const oneShown: RowView = {
    ...short,
    actions: short.actions.filter(a => a.press.action !== 'answer' || a === firstAnswer),
  }
  expect(rowKeyPlan(short, true).answerRow).not.toBeNull()
  expect(rowKeyPlan(described, true).answerRow).toBeNull()
  expect(rowKeyPlan(oneShown, true).answerRow).toBeNull()

  expect(answersFitLine([10, 8], 2, 20)).toBe(true)
  expect(answersFitLine([10, 8], 2, 19)).toBe(false)
  const wide = ['检查一下', '以后再说'].map(cellWidth)
  expect(wide).toEqual([8, 8])
  expect(answersFitLine(wide, 2, 18)).toBe(true)
  expect(answersFitLine(wide, 2, 17)).toBe(false)
})

const ask = (id: string, turn: number, kind: Item['kind'] = 'question'): Item => ({
  id,
  kind,
  label: null,
  ask: `Ask ${id}`,
  options: [],
  rec: null,
  helps: [],
  turn,
  at: turn,
  from: 'record',
})

test('the inbox view lists questions and tasks newest reply first, counts each open one as waiting, and marks an open question ? and an open task □', () => {
  const s = emptySession()
  const v = inboxView({
    sent: [],
    ledger: { ...s.ledger, items: [ask('q1', 1), ask('t1', 2, 'task'), ask('q2', 3)] },
    lastActions: {},
    notes: {},
    turns: s.presence,
    sessionPrs: NO_SESSION_PRS,
    settleWindowMs: SETTLED_MS,
    status: perTurnStatus({ is: 'fresh' }),
    now: 10,
    replies: {},
    discarded: {},
    shownSince: null,
    lastTypedMessageAt: null,
    listInput: null,
  })
  expect(v.needsYou.questions.map(r => r.id)).toEqual(['q2', 'q1'])
  expect(v.needsYou.tasks.map(r => r.id)).toEqual(['t1'])
  expect(v.needsYou.count).toBe(3)
  expect(v.findings.count).toBe(0)
  expect([...v.needsYou.questions, ...v.needsYou.tasks].map(r => rowMark(r))).toEqual([
    { text: '?', isRunning: false, tone: 'needsYou' },
    { text: '?', isRunning: false, tone: 'needsYou' },
    { text: '□', isRunning: false, tone: 'tasks' },
  ])
})

test('an open issue and an open opportunity each carry the icon of their kind', () => {
  const rows = sessionView(demoSession(AT, 'Claude'), AT, SETTLED_MS).findings.rows
  const marksOf = (kind: 'issue' | 'opportunity') => [
    ...new Set(
      rows.filter(r => r.finding?.kind === kind && r.state.is === 'open' && !r.feedback).map(r => rowMark(r)?.text),
    ),
  ]
  expect(marksOf('issue')).toEqual(['▲'])
  expect(marksOf('opportunity')).toEqual(['✦'])
})

test('the footer shows a failed update on every tab but PRs, and on Status puts the page’s failure first, then the update’s, then its quiet note', () => {
  const failed = perTurnStatus({ is: 'stale', since: null, why: 'failed' })
  expect(typeof failed.error).toBe('string')
  expect(perTurnStatus({ is: 'checking' })).toEqual({ error: null })
  const pageFailed = { sync: { is: 'stale', since: 1, why: 'failed' }, syncText: 'page' } as const
  const quiet = { sync: { is: 'stale', since: 1, why: 'quiet' }, syncText: 'old' } as const
  expect(footerError('prs', failed, null)).toBe(null)
  expect(footerError('needsYou', failed, pageFailed)).toBe(failed.error)
  expect(footerError('overview', failed, pageFailed)).toBe('page')
  expect(footerError('overview', failed, quiet)).toBe(failed.error)
  expect(footerError('overview', perTurnStatus({ is: 'fresh' }), quiet)).toBe('old')
})

test('stepping through a list wraps past either end, and with nothing selected starts from the end it steps toward', () => {
  expect(steppedIndex(2, 1, 3)).toBe(0)
  expect(steppedIndex(0, -1, 3)).toBe(2)
  expect(steppedIndex(-1, 1, 3)).toBe(0)
  expect(steppedIndex(-1, -1, 3)).toBe(2)
  expect(steppedIndex(-1, 1, 0)).toBe(-1)
})
