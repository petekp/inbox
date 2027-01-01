import { describe, expect, expectTypeOf, test } from 'bun:test'
import { closeItem } from '../../core/domain/ledger-close'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { remoteRowDigest } from '../../core/remote/remote-commands'
import { feedbackTone } from '../../core/view/feedback'
import { rowMark } from '../../core/view/rows'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import type { Result } from '../app.contract'
import { VIEW_SCHEMA } from '../wire-schema'
import { clientSnapshot } from '../bridge/client-schema'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { finalizeSessionSnapshot, projectInbox } from '../bridge/inbox-projection'
import { projectPrs } from '../bridge/pr-view'
import { projectRowGroups } from '../bridge/row-view'
import type { AllowedAction } from '../bridge/row-view'
import { projectStatus } from '../bridge/status-view'
import { isSnapshot } from '../client-view'
import { fixtureSession } from '../tools/fixture-state'
import type { Session } from '../../types'

const binding = {
  source: 'demo' as const,
  socket: '/fixture/core.sock',
  appHome: '/fixture/app',
  session: 'fixture',
  terminal: 't1',
}

async function projectFrom(state: Session, published: Session, now: number) {
  return projectInbox(
    binding,
    state,
    {
      sessionId: binding.session,
      published,
      agent: 'Claude',
      signInHost: 'claude-code',
      name: 'Fixture',
      connected: true,
      waiting: true,
      writtenAt: now,
      fetching: false,
      reliable: true,
      canPublish: true,
      durable: true,
      actions: REMOTE_ACTIONS,
    },
    now,
    NO_HOLDS,
    NO_VIEW_PREFERENCES,
  )
}

async function makeFullSnapshot(now: number) {
  const state = fixtureSession(now)
  const projected = await projectFrom(state, state, now)
  const full: Result<'loadInbox'> = {
    ...projected.snapshot,
    connectionState: 'connected',
    key: 'fixture-key',
    readOnly: false,
    rowVersion: 'v1',
    prVersion: 'v1',
  }
  return { state, projected, full }
}

describe('schema=5 view projections', () => {
  test('projectRowGroups populates rowMark, hasTree, feedbackTone and button emphasis/out', async () => {
    const now = 1_700_000_000_000
    const base = fixtureSession(now)
    const questionWithTree = base.ledger.items.find(item => item.id === 'i11')!
    const questionWithoutTree = base.ledger.items.find(item => item.id === 'i15')!
    questionWithoutTree.context = undefined
    const settledTask = base.ledger.items.find(item => item.kind === 'task')!
    const ledger = closeItem(base.ledger, settledTask.id, { how: 'done', outcome: 'done' }, now - 5_000)
    const state = {
      ...base,
      ledger,
      presence: { ...base.presence, isTurnRunning: true, turnsStarted: base.presence.turnsStarted + 1 },
      lastActions: {
        ...base.lastActions,
        i13: {
          kind: 'talk' as const,
          action: 'explain',
          text: 'Explain',
          at: now - 1_000,
          turnsStarted: base.presence.turnsStarted + 1,
        },
      },
    }
    const view = sessionView(state, now, 60_000, { ...NO_HOLDS, shownSince: now - 60_000 })
    const allowed = new Map<string, AllowedAction>()
    const groups = projectRowGroups(binding, view, new Map(), allowed, REMOTE_ACTIONS, now)

    const askRows = groups.askGroups.flatMap(g => g.rows)
    const qTree = askRows.find(r => r.id === questionWithTree.id)!
    const qBare = askRows.find(r => r.id === questionWithoutTree.id)!
    const settledOk = askRows.find(r => r.id === settledTask.id)!
    const discussed = askRows.find(r => r.id === 'i13')!
    const openFinding = groups.findingGroups.flatMap(g => g.rows)[0]!

    const qTreeSource = view.needsYou.questions.find(r => r.id === questionWithTree.id)!
    const qBareSource = view.needsYou.questions.find(r => r.id === questionWithoutTree.id)!
    const openTask = askRows.find(r => r.kind === 'task' && r.state === 'open')!
    expect(qTree.mark).toBe(rowMark(qTreeSource)!.text)
    expect(qTree.mark).toBe('?')
    expect(qTree.hasTree).toBe(true)
    expect(openTask.mark).toBe('□')
    expect(openTask.markTone).toBe('tasks')
    expect(qBare.mark).toBe(rowMark(qBareSource)!.text)
    expect(qBare.hasTree).toBe(false)
    expect([openFinding.mark, openFinding.markTone]).toEqual(['▲', 'issue'])
    expect(openFinding.hasTree).toBe(false)

    expect(settledOk.hasTree).toBe(false)
    expect(settledOk.feedbackTone).toBe('muted')
    expect(settledOk.mark).toBe('✓')

    const discussedSource = view.needsYou.questions.find(r => r.id === 'i13')!
    expect(discussed.feedbackTone).toBe(feedbackTone(discussedSource.feedback))
    const explainBtn = discussed.shownActions.find(b => b.label.startsWith('Explain'))!
    expect(explainBtn.out).toBe(true)
    expect(explainBtn.disabled).toBe(true)

    const pinches = qTree.options.find(o => o.label === 'Pinch')!
    expect(pinches.button.emphasis).toBe('primary')
    expect(pinches.button.primary).toBe(true)
    expect(pinches.button.out).toBe(false)
    const normalOption = qTree.options.find(o => o.label === 'Flick')!
    expect(normalOption.button.emphasis).toBe('normal')
    expect(normalOption.button.primary).toBe(false)
    expect(qTree.shownActions.find(b => b.label === 'Dismiss')?.emphasis).toBe('quiet')
  })

  test('projectStatus draws the goal, whether it is met, and View on each row under a step', () => {
    const now = 1_700_000_000_000
    const state = fixtureSession(now)
    const open = projectStatus(sessionView(state, now, 60_000))
    expect(open).toMatchObject({ statusHasGoal: true, statusIsMet: false, statusMark: '' })
    expect(open.statusActions).toEqual(open.statusHeadingActions)
    expect(open.statusHeadingActions.map(a => a.label)).toEqual(['Edit', 'Remove'])
    const viewedBy = (id: string) =>
      open.statusRows.find(r => r.id === id)?.actions.map(a => ({ action: a.action, tab: a.tab, target: a.target }))
    expect(viewedBy('m2')).toEqual([{ action: 'press', tab: '', target: 'pr:acme/visor#31' }])
    expect(viewedBy('m3-i11')).toEqual([{ action: 'show-row', tab: 'asks', target: 'i11' }])

    const metState = structuredClone(state)
    const metGoal = metState.ledger.overview?.goal
    if (!metGoal) throw new Error('the fixture session has no goal')
    metGoal.metAt = now - 1_000
    const met = projectStatus(sessionView(metState, now, 60_000))
    expect(met).toMatchObject({ statusHasGoal: true, statusIsMet: true, statusMark: '✓' })
    const partDepths = (rows: typeof met.statusRows) => rows.filter(r => r.kind === 'part').map(r => r.depth)
    expect(new Set(partDepths(met.statusRows))).toEqual(new Set([1]))
    expect(new Set(partDepths(open.statusRows))).toEqual(new Set([0]))

    const noGoalState = structuredClone(state)
    if (noGoalState.ledger.overview) noGoalState.ledger.overview.goal = null
    const noGoal = projectStatus(sessionView(noGoalState, now, 60_000))
    expect(noGoal.statusHasGoal).toBe(false)
    expect(noGoal.statusRows[0]).toMatchObject({ kind: 'part', title: 'Needs you' })
  })

  test('projectPrs sets number, isFirstBlock, and control emphasis/out including settled Undo', async () => {
    const now = 1_700_000_000_000
    const base = fixtureSession(now)
    const firstPr = base.prViews.views['acme/visor#33']!
    const state = {
      ...base,
      ledger: {
        ...base.ledger,
        prs: base.ledger.prs.filter(ref => ref !== firstPr.ref),
        items: base.ledger.items.map(i => ({ ...i, ask: i.ask.replace(/#33/g, ''), helps: [] })),
      },
      lastActions: {
        ...base.lastActions,
        [`pr:${firstPr.ref}`]: {
          kind: 'mark' as const,
          action: 'pr-dismiss',
          text: 'Dismissed',
          at: now - 2_000,
          turnsStarted: base.presence.turnsStarted,
        },
      },
    }
    const view = sessionView(state, now, 60_000, { ...NO_HOLDS, shownSince: now - 60_000 })
    const allowed = new Map<string, AllowedAction>()
    const pr = projectPrs(view, state.prViews, 'Claude', now, () => '', {
      binding,
      version: 'v1',
      versions: new Map(),
      allowed,
      actions: REMOTE_ACTIONS,
    })

    const blocks = pr.prLines.filter(line => line.kind === 'block')
    expect(blocks.length).toBeGreaterThanOrEqual(2)
    expect(blocks[0]!.number).toBe(`#${view.prs.drawn[0]!.pr.number}`)
    expect(blocks[0]!.isFirstBlock).toBe(true)
    expect(blocks[1]!.isFirstBlock).toBe(false)
    expect(blocks[1]!.number).toBe(`#${view.prs.drawn[1]!.pr.number}`)

    const settledBlock = blocks.find(b => b.id === `pr:${firstPr.ref}`)!
    expect(settledBlock.controls).toHaveLength(1)
    expect(settledBlock.controls[0]).toMatchObject({ label: 'Undo', emphasis: 'normal', out: false })
    expect(settledBlock).toMatchObject({ detail: 'Dismissed', feedback: '', color: '-exact-secondary-label' })

    const versionAt = async (at: number) => {
      const { snapshot } = await projectFrom(state, state, at)
      return finalizeSessionSnapshot(snapshot, 'fixture', 'active', false).prVersion
    }
    expect(await versionAt(now + 60_000)).not.toBe(await versionAt(now))

    const heldExpiredState = {
      ...state,
      lastActions: {
        ...state.lastActions,
        'acme/visor#31 thread DT1': {
          kind: 'talk' as const,
          action: 'thread-discuss',
          text: 'Discuss',
          at: now - 3_000,
          turnsStarted: base.presence.turnsStarted,
        },
      },
    }
    const expiredPr = projectPrs(
      sessionView(heldExpiredState, now, 500, { ...NO_HOLDS, shownSince: now - 60_000 }),
      state.prViews,
      'Claude',
      now,
      () => '',
      {
        binding,
        version: 'v1',
        versions: new Map(),
        allowed: new Map(),
        actions: REMOTE_ACTIONS,
      },
    )
    const expiredBlock = expiredPr.prLines.find(b => b.id === `pr:${firstPr.ref}`)!
    expect(expiredBlock.controls).toHaveLength(1)
    expect(expiredBlock.controls[0]).toMatchObject({ label: 'Undo', emphasis: 'spent', disabled: true })
    const quietPr = projectPrs(
      sessionView(state, now, 500, { ...NO_HOLDS, shownSince: now - 60_000 }),
      state.prViews,
      'Claude',
      now,
      () => '',
      { binding, version: 'v1', versions: new Map(), allowed: new Map(), actions: REMOTE_ACTIONS },
    )
    expect(quietPr.prLines.find(b => b.id === `pr:${firstPr.ref}`)?.controls ?? []).toEqual([])

    const activePr = blocks.find(line => line.id === 'pr:acme/visor#31')
    if (!activePr) throw new Error('Missing the PR with conflicts')
    expect(activePr.controls.map(c => [c.label, c.emphasis])).toEqual([
      ['Resolve conflicts', 'primary'],
      ['Open PR', 'normal'],
    ])
    const fixButton = activePr.controls.find(c => c.label === 'Resolve conflicts')
    expect(fixButton?.primary).toBe(true)
    expect(fixButton?.out).toBe(false)
  })

  test('clientSnapshot preserves current schema fields and strips them for schema=1 or null while isSnapshot accepts current schema', async () => {
    const now = 1_700_000_000_000
    const { full } = await makeFullSnapshot(now)

    expect(isSnapshot(full)).toBe(true)
    expectTypeOf(full).toEqualTypeOf<Result<'loadInbox'>>()

    const current = clientSnapshot(full, VIEW_SCHEMA)
    expect(current).toBe(full)

    const v1 = clientSnapshot(full, 1) as Record<string, unknown>
    const legacy = clientSnapshot(full, null) as Record<string, unknown>
    expect(v1).toEqual(legacy)

    expect('askGroups' in v1).toBe(false)
    expect('findingGroups' in v1).toBe(false)
    expect('prLines' in v1).toBe(false)
    expect('prClosed' in v1).toBe(false)
    expect('statusHeadingActions' in v1).toBe(false)
    expect('statusActions' in v1).toBe(false)

    const v1Asks = v1.asks as Record<string, unknown>[]
    expect(v1Asks.length).toBeGreaterThan(0)
    expect('hasTree' in v1Asks[0]!).toBe(false)
    expect('feedbackTone' in v1Asks[0]!).toBe(false)
    const v1Buttons = v1Asks[0]!.actions as Record<string, unknown>[]
    expect(v1Buttons.length).toBeGreaterThan(0)
    expect('emphasis' in v1Buttons[0]!).toBe(false)
    expect('out' in v1Buttons[0]!).toBe(false)
    expect('primary' in v1Buttons[0]!).toBe(true)

    const v1StatusRows = v1.statusRows as Record<string, unknown>[]
    expect(v1StatusRows.length).toBeGreaterThan(0)
    expect(Object.keys(v1StatusRows[0]!).sort()).toEqual(['depth', 'detail', 'id', 'mark', 'title'])
    expect(v1.questionCount).toBe(full.questionCount)
    expect(v1.taskCount).toBe(full.taskCount)
  })
})

test('row and Resume versions hash the session as its host published it, not as this build converted it', async () => {
  const now = 1_700_000_000_000
  const state = fixtureSession(now)
  state.stop = {
    kind: 'api-error',
    apiError: { cause: 'overloaded', text: null },
    detail: 'overloaded',
    resets: null,
    at: now - 1,
  }
  state.presence.isTurnRunning = false
  const rowId = state.ledger.items[0]?.id
  if (rowId === undefined) throw new Error('the fixture has no item')
  const published: Session = {
    ...state,
    stop: { ...state.stop, apiError: null },
    lastActions: { ...state.lastActions, [rowId]: { kind: 'talk', action: 'explain', text: 'Explain', at: now - 2 } },
  }
  const { versions } = await projectFrom(state, published, now)
  expect(versions.get('session')).toBe(await remoteRowDigest(published, 'session'))
  expect(versions.get(rowId)).toBe(await remoteRowDigest(published, rowId))
})
