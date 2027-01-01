import { expect, test } from 'bun:test'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { remoteRowDigest } from '../../core/remote/remote-commands'
import { sessionSummaryOf } from '../../core/remote/summary'
import { ROW_COPY, allRows } from '../../core/view/rows'
import { sessionView } from '../../core/view/session-view'
import type { LastAction, Session } from '../../types'
import { NO_POINTS } from '../bridge/points-view'
import { projectRowGroups, type AllowedAction } from '../bridge/row-view'
import { ownRowsOf } from '../bridge/scoped-actions'
import { resolveScopedAction, registerScopedActions } from '../bridge/scoped-targets'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { isSnapshot } from '../client-view'
import { fixtureSession } from '../tools/fixture-state'
import { SCOPE_ALL_ID } from '../view-limits'

const KEY = sessionKeyOf('herdr', 'local', 's1')
const binding = { source: 'demo' as const, socket: '/core.sock', appHome: '/app', session: 's1', terminal: 't1' }
const now = Date.now()
const REMOTE_ACTIONS = ['answer', 'address', 'discuss', 'explain', 'dismiss', 'type', 'step', 'pr-fix-all']

type Reading = { isReadOnly?: boolean; isOwnPageRead?: boolean }

async function onEveryProject(
  s: Session,
  id: string,
  last: LastAction,
  { isReadOnly = false, isOwnPageRead = true }: Reading = {},
) {
  const session = { ...s, lastActions: { [id]: last } }
  const view = sessionView(session, now, 1000)
  const allowed = new Map<string, AllowedAction>()
  const { askGroups, findingGroups } = projectRowGroups(
    binding,
    view,
    new Map([[id, await remoteRowDigest(session, id)]]),
    allowed,
    REMOTE_ACTIONS,
  )
  const asks = askGroups.flatMap(g => g.rows)
  const findings = findingGroups.flatMap(g => g.rows)
  const own = ownRowsOf({ snapshot: { asks, findings, points: NO_POINTS }, view, allowed })
  const summary = sessionSummaryOf({
    ...{ sessionKey: KEY, sessionId: 's1', provider: 'herdr', client: 'claude-code', host: 'local', name: 'Builds' },
    ...{ project: '/repo', agent: 'Claude', writtenAt: now, session, view },
    remoteActions: REMOTE_ACTIONS,
  })
  const { view: page, actions } = projectScopedSnapshot({
    ...{ scopeId: SCOPE_ALL_ID, summaries: [summary], now, isReadOnlySession: () => isReadOnly },
    ownRowOf: (_, row) => (isOwnPageRead ? own.get(row) : undefined),
  })
  registerScopedActions(actions)
  if (!isSnapshot(page)) throw new Error('expected a page')
  const row = [...page.asks, ...page.findings].find(r => r.id.endsWith(id))
  if (!row) throw new Error('The page does not list ' + id)

  const ownRow = [...asks, ...findings].find(r => r.id === id)
  return { row, ownRow, buttons: row.shownActions, keys: new Set(row.shownActions.map(b => b.key)) }
}

const failed = { state: 'failed', reason: 'the chat is closed' } as const

test('a question whose answer was not sent offers Try again after its answers, and it sends the same answer', async () => {
  const s = fixtureSession(now)
  const question = s.ledger.items.find(i => i.kind === 'question' && i.options.length > 1)
  const option = question?.options[1]
  if (!question || option === undefined) throw new Error('The fixture has no question with answers')
  const last: LastAction = { kind: 'handoff', action: 'answer', text: option, at: now, delivery: failed }
  const { row, buttons, keys } = await onEveryProject(s, question.id, last)
  const retry = buttons[row.options.length]

  expect(row.feedback).toStartWith('Not sent')
  expect(retry).toMatchObject({ label: ROW_COPY.retry, icon: 'retry', disabled: false })
  expect(keys.size).toBe(buttons.length)
  expect(resolveScopedAction(retry?.key ?? '', SCOPE_ALL_ID)?.press).toEqual({
    ...{ action: 'answer', id: question.id, option },
  })
  const readOnly = await onEveryProject(s, question.id, last, { isReadOnly: true })
  expect(readOnly.buttons[row.options.length]).toMatchObject({ label: ROW_COPY.retry, disabled: true })
})

test('Try again stands at the same place on both pages, for every question and task', async () => {
  const s = fixtureSession(now)
  const withSteps = s.ledger.items.filter(i => i.kind === 'task' && i.helps.length > 0)
  const [withResults] = withSteps
  if (!withResults || withSteps.length < 2) throw new Error('The fixture has too few tasks with steps')
  withResults.options = ['It works', 'It fails']
  for (const item of s.ledger.items.filter(i => !i.prAsk)) {
    const last: LastAction = { kind: 'talk', action: 'explain', text: 'Explain', at: now, delivery: failed }
    const { row, ownRow } = await onEveryProject(s, item.id, last)
    const untilRetry = (labels: string[] = []) => labels.slice(0, labels.indexOf(ROW_COPY.retry) + 1)
    const expected = untilRetry(ownRow?.allActions.map(b => b.label))
    expect(expected.at(-1)).toBe(ROW_COPY.retry)
    expect(untilRetry(row.allActions.map(b => b.label))).toEqual(expected)
  }
})

test('a step or a pull request’s Fix that was not sent stays beside its Try again, each with its own key', async () => {
  const s = fixtureSession(now)
  const task = s.ledger.items.find(i => i.kind === 'task' && i.helps.some(h => h.kind === 'run'))
  const pr = allRows(sessionView(s, now, 1000)).find(row => row.item?.prAsk)
  if (!task || !pr) throw new Error('The fixture has no task with a step to run, or no pull request that asks')
  task.options = ['It works', 'It fails']
  for (const [id, action, text] of [
    [task.id, 'step-0', 'Run gesture tests'],
    [pr.id, 'pr-fix-all', 'Address all'],
  ] as const) {
    const last: LastAction = { kind: 'handoff', action, text, at: now, delivery: failed }
    const { buttons, keys } = await onEveryProject(s, id, last)
    const sentBy = ({ key }: { key: string }) => resolveScopedAction(key, SCOPE_ALL_ID)?.press
    const retries = buttons.filter(b => b.icon === 'retry')
    const [retry] = retries
    if (!retry) throw new Error('The row has no Try again')
    const first = buttons.find(b => b.label === text)

    expect(retries).toMatchObject([{ label: ROW_COPY.retry, disabled: false }])
    expect(keys.size).toBe(buttons.length)
    expect(sentBy(retry)?.action).toBe(action === 'step-0' ? 'step' : action)
    expect(first && sentBy(first)).toEqual(sentBy(retry))
  }
})

test('a pull request’s Fix that was not sent and its Try again have their own keys before the session’s own page is read', async () => {
  const s = fixtureSession(now)
  const pr = allRows(sessionView(s, now, 1000)).find(row => row.item?.prAsk)
  if (!pr) throw new Error('The fixture has no pull request that asks')
  const last: LastAction = { kind: 'handoff', action: 'pr-fix-all', text: 'Address all', at: now, delivery: failed }
  const { buttons, keys } = await onEveryProject(s, pr.id, last, { isOwnPageRead: false })

  expect(buttons.map(b => b.label)).toContain(ROW_COPY.retry)
  expect(buttons.map(b => b.label)).toContain('Address all')
  expect(keys.size).toBe(buttons.length)
})

test('a finding whose Fix was not sent offers Try again first', async () => {
  const s = fixtureSession(now)
  const [finding] = s.ledger.findings
  if (!finding) throw new Error('The fixture has no finding')
  const { id } = finding
  const last: LastAction = { kind: 'handoff', action: 'address', text: 'Fix', at: now, delivery: failed }
  const { buttons, keys } = await onEveryProject(s, id, last)

  expect(buttons[0]).toMatchObject({ label: ROW_COPY.retry, disabled: false })
  expect(keys.size).toBe(buttons.length)
  expect(resolveScopedAction(buttons[0]?.key ?? '', SCOPE_ALL_ID)?.press).toEqual({ action: 'address', id })
})

test('a question and a finding explained two minutes ago count their age from then, as on their session’s own page', async () => {
  const s = fixtureSession(now)
  const item = s.ledger.items.find(i => i.kind === 'question')
  const [finding] = s.ledger.findings
  if (!item || !finding) throw new Error('The fixture has no question or no finding')
  item.at = now - 12 * 60_000
  finding.at = now - 12 * 60_000
  const explained: LastAction = { kind: 'talk', action: 'explain', text: 'Explain', at: now - 2 * 60_000 }

  for (const { id } of [item, finding]) {
    const { row } = await onEveryProject(s, id, { ...explained, repliedAt: now - 60_000 })
    expect(row.age).toBe('2m')
  }
})
