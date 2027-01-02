import { expect, test } from 'bun:test'
import { REMOTE_ACTIONS, RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { DOT } from '../../core/view/rows'
import { emptySession } from '../../core/view/session-files'
import { NO_HOLDS } from '../../core/view/timing'
import type { LastAction, Session } from '../../types'
import { REVIEW_STEP, withLateReview } from '../../tests/review-ask-session'
import { FIX_REF } from '../../tests/session-helpers'
import { missingTexts } from '../../tests/view-contract'
import { contractSessions } from '../../tests/view-contract-sessions'
import { openStepsFoldIds, stepsTexts } from '../../tests/view-contract-steps'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { finalizeSessionSnapshot, projectInbox } from '../bridge/inbox-projection'
import { changeFolds } from '../tools/fold-rules'
import { startFixture } from './fixture-server'

const NOW = 1_700_000_000_000
const AGENT = 'Claude'
const binding = {
  source: 'demo' as const,
  socket: '/fixture/core.sock',
  appHome: '/fixture/app',
  session: 'fixture',
  terminal: 't1',
}

const project = (state: Session, folds: string[] = [], actions: readonly string[] = RESUMING_REMOTE_ACTIONS) =>
  projectInbox(
    binding,
    state,
    {
      sessionId: binding.session,
      published: state,
      agent: AGENT,
      signInHost: 'claude-code',
      name: 'Fixture',
      connected: true,
      waiting: false,
      writtenAt: NOW,
      fetching: false,
      reliable: true,
      canPublish: true,
      durable: true,
      actions,
    },
    NOW,
    NO_HOLDS,
    { ...NO_VIEW_PREFERENCES, folds },
  )

type Snapshot = Awaited<ReturnType<typeof project>>['snapshot']

const shownTexts = (s: Snapshot): string =>
  [
    s.statusTitle,
    s.statusSummary,
    s.statusStop.note,
    ...s.statusNotes.map(n => n.text),
    s.statusSince.title,
    ...(s.statusSince.isOpen ? [...s.statusSince.sentences.map(x => x.text), s.statusSince.later] : []),
    s.statusDecided.text,
    ...(s.statusDecided.isOpen ? s.statusDecided.choices : []).flatMap(c => [
      c.text,
      ...(c.isOpen ? [c.why, c.label, c.note] : []),
    ]),
    ...s.statusRows.flatMap(r => [
      r.title,
      r.stall,
      r.failure,
      r.detail,
      r.merged,
      r.was,
      ...r.numbers.map(n => n.text),
    ]),
  ].join('\n')

function sessionNamed(name: string): Session {
  const found = contractSessions(NOW, AGENT).find(s => s.name === name)
  if (!found) throw new Error(`no contract session is named ${name}`)

  return found.session
}

const STOPPED = 'agent stopped while the person was away'

for (const { name, session } of contractSessions(NOW, AGENT))
  test(`the Exact snapshot holds every field of the Status page with its folds open: ${name}`, async () => {
    const page = (await project(session)).view.steps
    const open = openStepsFoldIds(page)
    const { snapshot } = await project(session, open)
    const expected = stepsTexts(page, { look: 'codex', now: NOW }, id => open.includes(id))

    expect(missingTexts('codex', expected, shownTexts(snapshot))).toEqual([])
    expect(snapshot.statusRows.filter(r => r.kind === 'step').map(r => [r.title, r.owner])).toEqual(
      page.steps.map(s => [s.name, s.owner?.text ?? '']),
    )
  })

function lostTurn(): Session {
  const s = sessionNamed(STOPPED)
  const { session: _continued, ...lastActions } = s.lastActions

  const activeTurn = { turn: s.presence.turnsStarted, runner: null, at: NOW - 60_000, isLost: true as const }

  return {
    ...s,
    stop: null,
    lastActions,
    presence: { ...s.presence, isTurnRunning: false, lastReplyAt: NOW - 120_000, activeTurn },
  }
}

test('Status offers Tell the agent to continue for a lost turn only when the host takes it', async () => {
  const taken = await project(lostTurn())
  const { key, disabled } = taken.snapshot.statusStop
  expect(disabled).toBe(false)
  expect(taken.allowed.get(key)?.press).toEqual({ action: 'resume', id: 'session' })
  expect((await project(lostTurn(), [], REMOTE_ACTIONS)).snapshot.statusStop.key).toBe('')
})

test('a choice the agent made alone takes a reply only on a host that lists it, and says what became of the reply', async () => {
  const s = sessionNamed('agent decided alone while the person was away')
  const { snapshot, allowed } = await project(s)
  const [choice] = snapshot.statusDecided.choices
  if (!choice) throw new Error('the snapshot has no choice')
  expect(allowed.get(choice.key)?.press).toEqual({ action: 'type', id: choice.id, text: '' })
  expect((await project(s, [], REMOTE_ACTIONS)).snapshot.statusDecided.choices[0]).toMatchObject({ key: '', label: '' })

  expect(choice.takeBackKey).toBe('')

  const unsent: LastAction = {
    kind: 'handoff',
    action: 'type',
    text: 'Reply',
    reply: 'Keep it',
    at: NOW,
    delivery: { state: 'failed', reason: 'the chat is closed' },
  }
  const failed = await project({ ...s, lastActions: { [choice.id]: unsent } })
  const takeBackKey = failed.snapshot.statusDecided.choices.find(c => c.id === choice.id)?.takeBackKey ?? ''
  expect(failed.allowed.get(takeBackKey)?.press).toEqual({ action: 'undo', id: choice.id })

  const readOnly = finalizeSessionSnapshot(failed.snapshot, 'fixture', 'connected', true)
  expect(readOnly.statusDecided.choices[0]).toMatchObject({ key: '', takeBackKey: '', disabled: true })
})

test('the Cancel of a reply to a choice has another key once a newer reply is held', async () => {
  const s = sessionNamed('agent decided alone while the person was away')
  const keysAt = async (at: number) => {
    const [choice] = (await project(s)).snapshot.statusDecided.choices
    if (!choice) throw new Error('the snapshot has no choice')
    const delivery = { state: 'held' as const, message: 'Keep it', until: NOW + 5000, by: null }
    const reply: LastAction = { kind: 'handoff', action: 'type', text: 'Reply', reply: 'Keep it', at, delivery }
    const { allowed } = await project({ ...s, lastActions: { [choice.id]: reply } })

    return [...allowed].flatMap(([key, { press }]) => (press.action === 'undo' && press.id === choice.id ? [key] : []))
  }
  const [earlier, newer] = [await keysAt(NOW - 2000), await keysAt(NOW - 1000)]

  expect([earlier.length, newer.length]).toEqual([1, 1])
  expect(newer).not.toEqual(earlier)
})

test('Asks shows the stop its count is for, with Resume, when the agent closed in the middle of a turn', async () => {
  const s = lostTurn()
  const { snapshot, allowed } = await project({ ...s, ledger: { ...s.ledger, items: [] } })
  const stop = snapshot.banners.find(b => b.id === 'stopped')
  expect(stop).toMatchObject({ title: 'Stopped', body: 'The agent closed before it finished.', label: 'Resume' })
  expect(allowed.get(stop?.key ?? '')?.press).toEqual({ action: 'resume', id: 'session' })
  expect(snapshot.asksEmptyTitle).toBe('')
})

test.each([
  ['stopped', 'api-error', { cause: 'overloaded', text: null }],
  ['stopped', 'usage-limit', null],
  ['stopped', 'billing', null],
  ['signed-out', 'sign-in', null],
] as const)('Asks says nothing under the %s banner of a stop of kind %s', async (banner, kind, apiError) => {
  const s = sessionNamed(STOPPED)
  const stop = { kind, apiError, detail: '', resets: null, at: NOW - 60_000 }
  const { snapshot } = await project({ ...s, stop, ledger: { ...s.ledger, items: [] } })
  expect(snapshot.banners.map(b => b.id)).toContain(banner)
  expect(snapshot.asksEmptyTitle).toBe('')
})

test('the helper sends a press of Tell the agent to continue after a lost turn', async () => {
  const fixture = await startFixture({ lostTurn: true })
  try {
    const { key, disabled } = fixture.view.statusStop
    expect(disabled).toBe(false)
    const response = await fixture.fetch('/api/press', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: fixture.session, key, text: '', operation: '7'.repeat(32), shownSince: 0 }),
    })
    expect(await response.json()).toMatchObject({ state: 'submitted' })
  } finally {
    await fixture.stop()
  }
})

test('a Continue that failed says why and can be pressed again', async () => {
  const { statusStop } = (await project(sessionNamed(STOPPED))).snapshot
  expect(statusStop).toMatchObject({ isSent: false, disabled: false, isFailure: true })
  expect(statusStop.note).toBe('Not sent: the chat is closed')
})

test('fold all shuts the note that opens by itself, and opens it again', async () => {
  const session = sessionNamed(STOPPED)
  const { snapshot, view } = await project(session)
  expect(snapshot.statusSince.isOpen).toBe(view.steps.note?.isOpenAtFirst ?? false)
  const plan = snapshot.foldPlans.find(p => p.tab === 'status')
  if (!plan) throw new Error('Status has no fold plan')
  const place = { folds: [], collapsed: [], collapses: [] } as unknown as Parameters<typeof changeFolds>[0][3]
  const shut = changeFolds(['s', 'fixture', plan, place, 'close'])
  const closed = (await project(session, shut.folds)).snapshot
  const workFolds = (s: Snapshot) => s.statusRows.filter(r => r.kind === 'work-fold').map(r => [r.id, r.foldOpen])
  expect(closed.statusSince.isOpen).toBe(false)
  expect(workFolds(closed)).toEqual([
    ['steps-done', false],
    ['also-running', false],
  ])
  const opened = changeFolds(['s', 'fixture', plan, { ...place, folds: shut.folds }, 'open'])
  const reopened = (await project(session, opened.folds)).snapshot
  expect(reopened.statusSince.isOpen).toBe(true)
  expect(workFolds(reopened)).toEqual([
    ['steps-done', true],
    ['also-running', true],
  ])
})

test('a step’s PR opens from its number, and one whose review is a day late offers Ask again only on a host that takes it', async () => {
  const s = withLateReview(emptySession(), NOW)
  const lineIn = ({ snapshot }: Awaited<ReturnType<typeof project>>) => {
    const row = snapshot.statusRows.find(r => r.id === REVIEW_STEP)
    if (!row) throw new Error('the snapshot has no line for the step')

    return row
  }
  const taken = await project(s)
  const line = lineIn(taken)
  const [number] = line.numbers
  expect([line.detail, number?.text]).toEqual([`Waiting on a reviewer${DOT}1d`, '#12'])
  expect(taken.allowed.get(number?.key ?? '')?.press).toEqual({ action: 'pr-open', ref: FIX_REF })
  const ask = line.actions.find(a => a.label === 'Ask again')
  expect(taken.allowed.get(ask?.key ?? '')?.press).toEqual({ action: 'pr-ask-review', ref: FIX_REF })

  const olderActions = RESUMING_REMOTE_ACTIONS.filter(a => a !== 'pr-ask-review')
  const older = lineIn(await project(s, [], olderActions))
  expect([older.detail, older.actions, older.numbers.length]).toEqual([`Waiting on a reviewer${DOT}1d`, [], 1])
})
