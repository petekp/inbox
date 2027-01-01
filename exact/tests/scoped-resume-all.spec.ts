import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionSummary, SummaryAsk } from '../../core/domain/session-tree'
import { sessionKeyOf } from '../../core/domain/session-tree'
import type { Precondition } from '../../core/domain/preconditions'
import { SETTLED_MS } from '../../core/view/timing'
import { writeLocalSummary } from '../../core/remote/local-provider'
import { applyLocalScopedPress, createBridgeLocalProvider } from '../bridge/local-sessions'
import { forgetResumeFailure, publishResumeAll, resolveResumeAll } from '../bridge/resume-all'
import { usedBy, visitTo } from '../bridge/page-visits'
import { registerScopedActions, resolveScopedAction } from '../bridge/scoped-targets'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { isSnapshot } from '../client-view'
import { SCOPE_ALL_ID } from '../view-limits'

const now = 1_700_000_000_000

const stopAsk = (at: number): SummaryAsk => ({
  id: 'session',
  kind: 'stop',
  title: 'Stopped: Overloaded',
  context: null,
  options: [],
  rec: null,
  recReason: null,
  isDesignChoice: false,
  desktopOnly: false,
  at,
  holdsUp: [],
  actions: ['Resume'],
  stopKind: 'api-error',
  lastResume: null,
})

function stopped(sessionId: string, isStopped = true): SessionSummary {
  return {
    format: 1,
    sessionKey: sessionKeyOf('herdr', 'local', sessionId),
    sessionId,
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: sessionId,
    project: '/repo/app',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: isStopped ? 'waiting' : 'running',
    writtenAt: now,
    pid: null,
    goal: null,
    head: null,
    isTurnRunning: !isStopped,
    isStopped,
    stopReason: null,
    counts: { needsYou: isStopped ? 1 : 0, findings: 0, prs: 0 },
    asks: isStopped ? [stopAsk(now - 1000)] : [],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: ['resume'] },
  }
}

const groupOf = (summaries: SessionSummary[], at: number) => {
  const { view } = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries, now: at })
  expect(isSnapshot(view)).toBe(true)
  const group = view.askGroups.find(g => g.id === 'api-error-stops')
  if (!group) throw new Error('expected the API error group')
  return group
}

test('Resume all in the All scope sends each session its Resume and reports each outcome on the heading', async () => {
  const root = mkdtempSync(join(tmpdir(), 'resume-all-'))
  try {
    const sessions = [stopped('s-a'), stopped('s-b')]
    const ready = groupOf(sessions, now)
    expect(ready.title).toBe('Stopped by an API error')
    expect(ready.actions.map(a => [a.label, a.out])).toEqual([['Resume 2', false]])
    expect(ready.result).toEqual([])

    const key = ready.actions[0]?.key ?? ''
    const offer = resolveResumeAll(key, SCOPE_ALL_ID)
    if (!offer) throw new Error('expected the offered Resume all')
    expect(resolveResumeAll(key, 'scope:fleet:' + 'a'.repeat(64))).toBeUndefined()

    const sent: string[] = []
    const labelsWhileSending: string[] = []
    const groupStates: string[] = []
    const receipt = await publishResumeAll(
      'r1',
      join(root, 'receipts', 'r1.json'),
      { key, text: '', session: SCOPE_ALL_ID, operation: 'f'.repeat(32) },
      offer,
      async request => {
        groupStates.push(JSON.parse(readFileSync(join(root, 'receipts', 'r1.json'), 'utf8')).state)
        sent.push(request.key)
        labelsWhileSending.push(
          groupOf(sessions, now)
            .actions.map(a => a.label)
            .join(),
        )
        return request.key === offer.resumes[0]?.key
          ? { ok: true, id: 'a', state: 'submitted', error: '' }
          : { ok: false, id: 'b', state: 'refused', error: 'This session does not support remote Resume.' }
      },
    )
    expect(receipt).toMatchObject({ ok: true, state: 'confirmed' })
    expect(sent).toEqual(offer.resumes.map(t => t.key))
    expect(new Set(sent).size).toBe(2)
    expect(groupStates).toEqual(['unconfirmed', 'unconfirmed'])
    expect(labelsWhileSending).toEqual(['Resuming 2…', 'Resuming 2…'])
    expect(resolveResumeAll(key, SCOPE_ALL_ID)).toBeUndefined()

    const awaitingHost = groupOf(sessions, now + 1000)
    expect(awaitingHost.actions.map(a => [a.label, a.out])).toEqual([['Resuming 2…', true]])
    const sentRow = awaitingHost.rows.find(r => r.id.includes('s-a'))
    expect(sentRow?.shownActions.filter(a => a.label === 'Resume').map(a => a.out)).toEqual([true])
    const refusedRow = awaitingHost.rows.find(r => r.id.includes('s-b'))
    expect(refusedRow).toMatchObject({
      feedback: 'Not sent: This session does not support remote Resume.',
      feedbackTone: 'error',
    })

    const resumedA = [stopped('s-a', false), stopped('s-b')]
    const settled = groupOf(resumedA, now + 2000)
    expect(settled.actions).toEqual([])
    expect(settled.result.map(p => p.text)).toEqual(['✓ Resumed 1', '1 failed'])

    const after = groupOf(resumedA, now + 2000 + SETTLED_MS)
    expect(after.result).toEqual([])
    expect(after.actions.map(a => [a.label, a.out])).toEqual([['Resume 1', false]])

    const againKey = after.actions[0]?.key ?? ''
    const again = resolveResumeAll(againKey, SCOPE_ALL_ID)
    if (!again) throw new Error('expected Resume all again')
    await publishResumeAll(
      'r2',
      join(root, 'receipts', 'r2.json'),
      { key: againKey, text: '', session: SCOPE_ALL_ID, operation: 'e'.repeat(32) },
      again,
      async () => ({ ok: true, id: 'c', state: 'submitted', error: '' }),
    )
    const noneStopped = [stopped('s-a', false), stopped('s-b', false)]
    const last = now + 3000 + SETTLED_MS
    const allResumed = groupOf(noneStopped, last)
    expect(allResumed.rows).toEqual([])
    expect(allResumed.actions).toEqual([])
    expect(allResumed.result.map(p => p.text)).toEqual(['✓ Resumed 1'])
    const { view: gone } = projectScopedSnapshot({
      scopeId: SCOPE_ALL_ID,
      summaries: noneStopped,
      now: last + SETTLED_MS,
    })
    expect(isSnapshot(gone) && gone.askGroups.some(g => g.id === 'api-error-stops')).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a Resume all result goes from a device at rest and stays on one whose person uses the list', async () => {
  const root = mkdtempSync(join(tmpdir(), 'resume-all-'))
  try {
    const at = now + 600 * SETTLED_MS
    const key = groupOf([stopped('s-u'), stopped('s-v')], at).actions[0]?.key ?? ''
    const offer = resolveResumeAll(key, SCOPE_ALL_ID)
    if (!offer) throw new Error('expected the offered Resume all')
    await publishResumeAll(
      'r6',
      join(root, 'receipts', 'r6.json'),
      { key, text: '', session: SCOPE_ALL_ID, operation: 'c'.repeat(32) },
      offer,
      async request =>
        request.key === offer.resumes[0]?.key
          ? { ok: true, id: 'a', state: 'submitted', error: '' }
          : { ok: false, id: 'b', state: 'refused', error: 'Host offline.' },
    )
    const summaries = [stopped('s-u', false), stopped('s-v')]
    const headingOn = (viewer: string, when: number) => {
      const visit = visitTo({ id: SCOPE_ALL_ID, viewer }, when)
      const { view } = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries, now: when, visit })
      if (!isSnapshot(view)) throw new Error('expected a snapshot')
      const group = view.askGroups.find(g => g.id === 'api-error-stops')
      return { result: group?.result.map(p => p.text), button: group?.actions[0] }
    }
    const shown = ['✓ Resumed 1', '1 failed']
    expect(headingOn('in use', at).result).toEqual(shown)
    expect(headingOn('at rest', at).result).toEqual(shown)

    const over = at + SETTLED_MS + 1000
    for (let when = at; when <= over; when += 500)
      usedBy({ id: SCOPE_ALL_ID, viewer: 'in use', isListActive: true }, when)
    const atRest = headingOn('at rest', over)
    expect(atRest.result).toEqual([])
    expect(atRest.button?.label).toBe('Resume 1')
    expect(headingOn('in use', over).result).toEqual(shown)
    expect(resolveResumeAll(atRest.button?.key ?? '', SCOPE_ALL_ID)?.resumes).toHaveLength(1)

    const stoppedUsing = over + 5000
    expect(headingOn('in use', stoppedUsing).result).toEqual([])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Resume all draws a session it could not confirm in the secondary label color', async () => {
  const root = mkdtempSync(join(tmpdir(), 'resume-all-'))
  try {
    const at = now + 100 * SETTLED_MS
    const ready = groupOf([stopped('s-c'), stopped('s-d')], at)
    const key = ready.actions[0]?.key ?? ''
    const offer = resolveResumeAll(key, SCOPE_ALL_ID)
    if (!offer) throw new Error('expected the offered Resume all')
    await publishResumeAll(
      'r3',
      join(root, 'receipts', 'r3.json'),
      { key, text: '', session: SCOPE_ALL_ID, operation: 'd'.repeat(32) },
      offer,
      async request => ({ ok: true, id: request.key, state: 'submitted', error: '' }),
    )

    const settled = groupOf([stopped('s-c', false), { ...stopped('s-d'), state: 'ended' }], at + 1000)
    expect(settled.result).toEqual([
      { text: '✓ Resumed 1', color: expect.stringMatching(/^light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\)$/) },
      { text: '1 not confirmed', color: '-exact-secondary-label' },
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Resume all is offered under a new key once a session it would resume stops again', () => {
  const at = now + 300 * SETTLED_MS
  const first = groupOf([{ ...stopped('s-g'), asks: [{ ...stopAsk(at - 1000), rowVersion: 'stop-1' }] }], at)
  const firstKey = first.actions[0]?.key ?? ''
  const second = groupOf([{ ...stopped('s-g'), asks: [{ ...stopAsk(at - 500), rowVersion: 'stop-2' }] }], at + 1)

  const secondKey = second.actions[0]?.key ?? ''

  expect(firstKey).toBeTruthy()
  expect(secondKey).toBeTruthy()
  expect(secondKey).not.toBe(firstKey)
  expect(resolveResumeAll(firstKey, SCOPE_ALL_ID)).toBeUndefined()
  expect(resolveResumeAll(secondKey, SCOPE_ALL_ID)).toBeDefined()
})

test('a Resume all send failure leaves its row once the session’s own Resume is sent or the session stops again', async () => {
  const root = mkdtempSync(join(tmpdir(), 'resume-all-'))
  try {
    const at = now + 200 * SETTLED_MS
    const sessions = [stopped('s-e'), stopped('s-f')]
    const ready = groupOf(sessions, at)
    const key = ready.actions[0]?.key ?? ''
    const offer = resolveResumeAll(key, SCOPE_ALL_ID)
    if (!offer) throw new Error('expected the offered Resume all')
    await publishResumeAll(
      'r4',
      join(root, 'receipts', 'r4.json'),
      { key, text: '', session: SCOPE_ALL_ID, operation: 'c'.repeat(32) },
      offer,
      async request => ({ ok: false, id: request.key, state: 'refused', error: 'Host offline.' }),
    )
    const feedbackOf = (summaries: SessionSummary[], session: string, when: number) =>
      groupOf(summaries, when).rows.find(r => r.id.includes(session))?.feedback

    expect(feedbackOf(sessions, 's-e', at + 1)).toBe('Not sent: Host offline.')
    expect(feedbackOf(sessions, 's-f', at + 1)).toBe('Not sent: Host offline.')

    forgetResumeFailure(sessionKeyOf('herdr', 'local', 's-f'))
    const stoppedAgain = [{ ...stopped('s-e'), asks: [stopAsk(at + 5)] }, stopped('s-f')]

    expect(feedbackOf(stoppedAgain, 's-e', at + 10)).toBe('')
    expect(feedbackOf(stoppedAgain, 's-f', at + 10)).toBe('')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a Resume all send failure gives way to a later Resume the host recorded for the same stop, as from another look', async () => {
  const root = mkdtempSync(join(tmpdir(), 'resume-all-'))
  try {
    const at = now + 400 * SETTLED_MS
    const sessions = [stopped('s-h')]
    const key = groupOf(sessions, at).actions[0]?.key ?? ''
    const offer = resolveResumeAll(key, SCOPE_ALL_ID)
    if (!offer) throw new Error('expected the offered Resume all')
    await publishResumeAll(
      'r5',
      join(root, 'receipts', 'r5.json'),
      { key, text: '', session: SCOPE_ALL_ID, operation: 'd'.repeat(32) },
      offer,
      async request => ({ ok: false, id: request.key, state: 'refused', error: 'Host offline.' }),
    )
    const feedbackOf = (summaries: SessionSummary[], when: number) =>
      groupOf(summaries, when).rows.find(r => r.id.includes('s-h'))?.feedback
    expect(feedbackOf(sessions, at + 1)).toBe('Not sent: Host offline.')

    const stop = sessions[0]?.asks[0]
    if (!stop) throw new Error('expected the stop row')
    const resumedElsewhere = [
      { ...stopped('s-h'), asks: [{ ...stop, lastResume: { at: at + 5, failure: 'agy is not running' } }] },
    ]
    expect(feedbackOf(resumedElsewhere, at + 10)).toBe('Not sent: agy is not running')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Resume all keeps a session not confirmed when its stop stays but the bridge can no longer write to it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'resume-all-'))
  try {
    const at = now + 500 * SETTLED_MS
    const ready = groupOf([stopped('s-h')], at)
    const key = ready.actions[0]?.key ?? ''
    const offer = resolveResumeAll(key, SCOPE_ALL_ID)
    if (!offer) throw new Error('expected the offered Resume all')
    await publishResumeAll(
      'r5',
      join(root, 'receipts', 'r5.json'),
      { key, text: '', session: SCOPE_ALL_ID, operation: 'h'.repeat(32) },
      offer,
      async request => ({ ok: true, id: request.key, state: 'unconfirmed', error: '' }),
    )

    const { view } = projectScopedSnapshot({
      scopeId: SCOPE_ALL_ID,
      summaries: [stopped('s-h')],
      now: at + 1000,
      isReadOnlySession: () => true,
    })
    expect(isSnapshot(view)).toBe(true)
    expect(view.askGroups.find(g => g.id === 'api-error-stops')?.result).toEqual([
      { text: '1 not confirmed', color: '-exact-secondary-label' },
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("an old Resume key of a local session whose summary has no row versions is refused once the session stopped again, and carries the stop's version once the session's summary gives one", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'resume-local-'))
  try {
    const files = {
      read: (path: string) =>
        Bun.file(path)
          .text()
          .catch(() => null),
      write: async (path: string, text: string) => void (await Bun.write(path, text)),
      move: async (from: string, to: string) => (await import('node:fs/promises')).rename(from, to),
    }
    const local = (stopAt: number): SessionSummary => ({
      ...stopped('s-local'),
      ...{ sessionKey: sessionKeyOf('local', 'local', 's-local'), provider: 'local', pid: process.pid },
      asks: [stopAsk(stopAt)],
    })
    const provider = createBridgeLocalProvider({ stateFolder: dir })
    const resumeOf = (summary: SessionSummary) => {
      const { view, actions } = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [summary], now })
      registerScopedActions(actions)
      if (!isSnapshot(view)) throw new Error('expected a snapshot')
      const key = view.asks.flatMap(r => r.actions).find(a => a.label === 'Resume')?.key ?? ''
      const target = resolveScopedAction(key, SCOPE_ALL_ID)
      if (!target) throw new Error('expected the Resume target')
      return target
    }
    const press = (target: NonNullable<ReturnType<typeof resolveScopedAction>>) =>
      applyLocalScopedPress({
        ...{ id: 'b'.repeat(64), requestKey: target.key, requestText: '', sessionKey: target.sessionKey },
        ...{ rowId: target.rowId, rowVersion: target.rowVersion, drawnAt: target.drawnAt, press: target.press },
        ...{ now, provider },
      })
    const first = local(now - 1000)
    await writeLocalSummary(files, dir, first)
    const drawn = resumeOf(first)
    expect(await press(drawn)).toHaveProperty('saved')

    await writeLocalSummary(files, dir, { ...local(now - 10), writtenAt: now + 1 })

    expect(await press(drawn)).toEqual({ refused: 'This changed before your press. Refresh and try again.' })

    const upgraded = local(now - 10)
    await writeLocalSummary(files, dir, { ...upgraded, writtenAt: now + 2 })
    const fromOldSummary = resumeOf(upgraded)
    const versioned = { ...local(now - 10), asks: [{ ...stopAsk(now - 10), rowVersion: 'stop-v2' }] }
    await writeLocalSummary(files, dir, { ...versioned, writtenAt: now + 3 })
    let sent: readonly Precondition[] = []
    const watched = {
      ...provider,
      apply: (...args: Parameters<typeof provider.apply>) => {
        sent = args[2]
        return provider.apply(...args)
      },
    }
    await applyLocalScopedPress({
      ...{ id: 'c'.repeat(64), requestKey: fromOldSummary.key, requestText: '', sessionKey: fromOldSummary.sessionKey },
      ...{ rowId: fromOldSummary.rowId, rowVersion: fromOldSummary.rowVersion, drawnAt: fromOldSummary.drawnAt },
      ...{ press: fromOldSummary.press, now, provider: watched },
    })
    expect(sent).toContainEqual({ kind: 'row-version', row: 'session', version: 'stop-v2' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
