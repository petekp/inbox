import { MAX_POINTS } from '../../core/domain/field-limits'
import { comparisonIn } from '../../core/domain/comparison'
import { projectBanners } from '../bridge/banner-view'
import { renderVersion } from '../bridge/render-version'
import { projectFolds } from '../bridge/fold-view'
import { changeFolds } from '../tools/fold-rules'
import { closeItem } from '../../core/domain/ledger-close'
import { askedOf } from '../../core/domain/responses'
import type { Session } from '../../types'
import { NO_HOLDS } from '../../core/view/timing'
import { collapseProjection, NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { withCollapse } from '../../core/view/collapse'
import { expect, test } from 'bun:test'
import { fixtureSession } from '../tools/fixture-state'
import { sessionView } from '../../core/view/session-view'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { remoteRowDigest } from '../../core/remote/remote-commands'
import { rowKeyPlan } from '../../core/view/action-plan'
import { projectRowGroups, type AllowedAction } from '../bridge/row-view'

const binding = {
  source: 'demo' as const,
  socket: '/fixture/core.sock',
  appHome: '/fixture/app',
  session: 'fixture',
  terminal: 't1',
}

async function projected() {
  const now = Date.now()
  const s = fixtureSession(now)
  const question = s.ledger.items.find(item => item.kind === 'question')!
  question.options = ['Pinch', 'Flick', 'Tap', 'Voice', 'Gaze', 'Automatic']
  question.optionDescriptions = { ...question.optionDescriptions, Voice: 'Say **dismiss**.' }
  const view = sessionView(s, now, 1000)
  const versions = new Map(
    await Promise.all(
      [...s.ledger.items, ...s.ledger.findings, ...s.ledger.closed, ...s.ledger.closedFindings].map(
        async row => [row.id, await remoteRowDigest(s, row.id)] as const,
      ),
    ),
  )
  const allowed = new Map<string, AllowedAction>()
  return { view, allowed, groups: projectRowGroups(binding, view, versions, allowed), question }
}

test('row transport preserves both shared action plans and their authorized presses', async () => {
  const { view, groups, allowed, question } = await projected()
  const source = view.needsYou.questions.find(row => row.id === question.id)!
  const row = groups.askGroups.flatMap(group => group.rows).find(row => row.id === question.id)!
  for (const all of [false, true]) {
    const plan = rowKeyPlan(source, all)
    const expected = [
      ...plan.options.map(option => option.action.press),
      ...[...plan.keys, ...plan.more]
        .filter(key => key.slot !== 'allOptions')
        .map(key => (key.slot === 'retry' ? key.press : key.action.press)),
    ]
    const buttons = (all ? row.allActions : row.shownActions).filter(button => button.command !== 'options')
    expect(buttons.map(button => allowed.get(button.key)?.press)).toEqual(expected)
  }
  expect(row.shownActions.some(button => button.command === 'options')).toBe(true)
  expect(row.actions.filter(action => action.command !== 'local')).toEqual(
    row.allActions.filter(action => action.command !== 'local'),
  )
  expect(row.allActions.some(button => button.command === 'options')).toBe(false)
  expect(row.contextParts.map(span => span.text).join('')).toBe(question.context!)
  expect(
    row.allOptions.find(option => option.label === 'Voice')?.body.some(span => span.bold && span.text === 'dismiss'),
  ).toBe(true)
})

test('the quiet buttons of a row, other than All options, are its follow-ups and come last', async () => {
  const { view, groups, allowed } = await projected()
  const sources = [...view.needsYou.questions, ...view.needsYou.tasks]
  const rows = groups.askGroups.flatMap(group => group.rows)
  expect(sources.flatMap(source => rowKeyPlan(source, false).more).length).toBeGreaterThan(0)
  for (const source of sources) {
    const row = rows.find(row => row.id === source.id)
    if (!row) throw new Error(`The projection has no row ${source.id}`)
    for (const all of [false, true]) {
      const buttons = all ? row.allActions : row.shownActions
      const followUps = buttons.filter(button => button.emphasis === 'quiet' && button.command !== 'options')
      expect(followUps.map(button => allowed.get(button.key)?.press)).toEqual(
        rowKeyPlan(source, all).more.map(key => key.action.press),
      )
      expect(buttons.slice(buttons.length - followUps.length)).toEqual(followUps)
    }
  }
})

test('a question the person asked about does not open by itself until the agent replies or changes it', () => {
  const s = fixtureSession(Date.now())
  const { turnsApplied } = s.presence
  const question = s.ledger.items.find(item => item.kind === 'question')
  if (!question) throw new Error('The fixture has no question')
  const asked = askedOf(question)
  const replied = {
    kind: 'talk',
    action: 'discuss',
    text: 'Discuss',
    at: 1,
    turnsStarted: turnsApplied - 1,
    asked,
  } as const
  const last = { ...replied, turnsStarted: turnsApplied }
  const opensWith = (lastActions: Session['lastActions']) =>
    projectRowGroups(binding, sessionView({ ...s, lastActions }, Date.now(), 1000), new Map(), new Map())
      .askGroups.flatMap(group => group.rows)
      .find(row => row.id === question.id)?.waiting

  expect(opensWith({})).toBe(true)
  expect(opensWith({ [question.id]: last })).toBe(false)
  expect(opensWith({ [question.id]: replied })).toBe(true)
  question.ask = 'Which gesture clears a glance now?'
  expect(opensWith({ [question.id]: last })).toBe(true)
})

test('a question lists its points under its context', async () => {
  const s = fixtureSession(Date.now())
  const question = s.ledger.items.find(item => item.kind === 'question')
  if (!question) throw new Error('The fixture has no question')
  question.options = []
  question.points = [
    { name: 'One pinch', text: 'It clears one glance.' },
    { name: 'Undo', text: 'The other hand brings it back.' },
  ]
  const groups = projectRowGroups(binding, sessionView(s, Date.now(), 1000), new Map(), new Map())
  const row = groups.askGroups.flatMap(group => group.rows).find(row => row.id === question.id)

  expect(row?.context).toBe(question.context)
  expect(row?.detail).toBe('1. One pinch: It clears one glance.\n2. Undo: The other hand brings it back.')
})

test('a previews page has room for every point of a question with the most points', () => {
  const choices = Array.from({ length: MAX_POINTS }, (_, n) => ({ name: `Rule ${n + 1}`, preview: '' }))
  const page = '<plaintext id="compare-data" hidden>' + JSON.stringify({ pick: '', choices })
  expect(comparisonIn(page)?.choices).toHaveLength(MAX_POINTS)
})

test('a finding opens its file without the line number, and its link as it was written', async () => {
  const s = fixtureSession(Date.now())
  const [finding] = s.ledger.findings
  if (!finding) throw new Error('The fixture has no finding')
  const targetOf = async (path: string) => {
    finding.path = path
    const allowed = new Map<string, AllowedAction>()
    const versions = new Map([[finding.id, await remoteRowDigest(s, finding.id)]])
    projectRowGroups(binding, sessionView(s, Date.now(), 1000), versions, allowed)
    return [...allowed.values()].flatMap(({ localEffects = [] }) =>
      localEffects.flatMap(effect => (effect.kind === 'open' ? [effect.target] : [])),
    )
  }
  expect(await targetOf('app.ts:42')).toContain('app.ts')
  expect(await targetOf('app.ts:42-50')).toContain('app.ts')
  for (const link of ['https://ci.example.com:8443', 'https://example.com/runs?at=10:30'])
    expect(await targetOf(link)).toContain(link)
})

test('a button names the picture or PDF it opens in the iPhone’s viewer, and no other file', async () => {
  const s = fixtureSession(Date.now())
  const [finding] = s.ledger.findings
  if (!finding) throw new Error('The fixture has no finding')
  const viewerFileOf = (path: string) => {
    finding.path = path
    const groups = projectRowGroups(binding, sessionView(s, Date.now(), 1000), new Map(), new Map())
    const row = groups.findingGroups.flatMap(group => group.rows).find(({ id }) => id === finding.id)
    return row?.allActions.map(action => action.viewerFile).filter(name => name !== '')
  }
  expect(viewerFileOf('/shots/plan.pdf')).toEqual(['plan.pdf'])
  expect(viewerFileOf('/shots/after.png')).toEqual(['after.png'])
  for (const path of ['/shots/drawing.svg', '/shots/page.html', '/shots/notes.txt', 'https://example.com/a.png'])
    expect(viewerFileOf(path)).toEqual([])
})

test('extended host actions stay disabled until the publisher advertises them', async () => {
  const { view, groups, allowed } = await projected()
  const legacy = groups.askGroups
    .flatMap(group => group.rows)
    .find(row => row.allActions.some(action => action.label === 'Compare'))!
  expect(legacy.allActions.find(action => action.label === 'Compare')?.disabled).toBe(true)
  const updated = projectRowGroups(binding, view, new Map(), allowed, REMOTE_ACTIONS)
  const current = updated.askGroups.flatMap(group => group.rows).find(row => row.id === legacy.id)!
  expect(current.allActions.find(action => action.label === 'Compare')?.disabled).toBe(false)
})

test('a viewer keeps its own collapse until newer row information arrives', () => {
  const now = 1_000_000
  const host = withCollapse(fixtureSession(now), 'i12', true, now)
  const first = collapseProjection(host, NO_VIEW_PREFERENCES, now)
  expect(first.collapsed).toEqual([])
  const preferences = { folds: [], collapsed: ['i11'], collapses: [{ id: 'i11', value: first.offer('i11') }] }
  const kept = collapseProjection(host, preferences, now + 10)
  expect(kept.collapsed).toEqual(['i11'])
  expect(kept.collapses).toEqual(preferences.collapses)
  expect(Object.keys(host.collapsed)).toEqual(['i12'])
  const updated = {
    ...host,
    ledger: {
      ...host.ledger,
      items: host.ledger.items.map(item => (item.id === 'i11' ? { ...item, reportedAt: now + 20 } : item)),
    },
  }
  const opened = collapseProjection(updated, preferences, now + 30)
  expect(opened.collapsed).toEqual([])
  expect(opened.collapses).toEqual([])
  expect(opened.collapseInput).toEqual({ ids: preferences.collapsed, entries: preferences.collapses })
  expect(Object.keys(host.collapsed)).toEqual(['i12'])
})

test('a settled task exposes its shared Undo action through the client transport', async () => {
  const now = Date.now()
  const before = fixtureSession(now)
  const task = before.ledger.items.find(item => item.kind === 'task')!
  const state = { ...before, ledger: closeItem(before.ledger, task.id, { how: 'done', outcome: 'done' }, now) }
  const view = sessionView(state, now, 5120, { ...NO_HOLDS, shownSince: now - 1 })
  const allowed = new Map<string, AllowedAction>()
  const groups = projectRowGroups(
    binding,
    view,
    new Map([[task.id, await remoteRowDigest(state, task.id)]]),
    allowed,
    REMOTE_ACTIONS,
    now,
  )
  const row = groups.askGroups.flatMap(group => group.rows).find(row => row.id === task.id)!
  expect(row.state).toBe('settled')
  expect(row.latestUndo).toBe(true)
  expect(row.shownActions.map(action => action.label)).toEqual(['Undo'])
  expect(row.allActions[0]!.command).toBe('undo')
  const second = before.ledger.items.filter(item => item.kind === 'task')[1]!
  const later = { ...state, ledger: closeItem(state.ledger, second.id, { how: 'done', outcome: 'done' }, now + 1) }
  const latest = projectRowGroups(
    binding,
    sessionView(later, now + 1, 5120, { ...NO_HOLDS, shownSince: now - 1 }),
    new Map(),
    new Map(),
    REMOTE_ACTIONS,
    now + 1,
  )
  expect(
    latest.askGroups
      .flatMap(group => group.rows)
      .filter(row => row.latestUndo)
      .map(row => row.id),
  ).toEqual([second.id])
  expect(allowed.get(row.shownActions[0]!.key)).toMatchObject({
    press: { action: 'undo', id: task.id },
    disabled: false,
  })
})

test('Fold all keeps other tabs and uses the captured collapse records', () => {
  const now = Date.now()
  const state = fixtureSession(now)
  const original = structuredClone(state)
  const first = collapseProjection(state, NO_VIEW_PREFERENCES, now)
  const kept = { id: 'f23', value: first.offer('f23') }
  const preferences = { folds: ['quiet'], collapsed: ['f23'], collapses: [kept] }
  const capture = collapseProjection(state, preferences, now)
  const view = sessionView(capture.state, now, 5120)
  const plan = projectFolds(view, capture.offer).find(plan => plan.tab === 'asks')!
  const place = {
    id: 'session',
    name: 'Fixture',
    tab: 'asks',
    asksExpanded: 'i11',
    findsExpanded: '',
    prsExpanded: '',
    asksTop: 0,
    findsTop: 0,
    statusTop: 0,
    prsTop: 0,
    leftAt: 0,
    reply: '',
    options: [],
    ...preferences,
  }
  const closed = changeFolds(['first', 'session', plan, place, 'toggle'])
  expect(closed.collapsed).toContain('i11')
  expect(closed.collapsed).toContain('i14')
  expect(closed.collapses.find(entry => entry.id === 'i11')?.value).toBe(capture.offer('i11'))
  expect(closed.collapses.find(entry => entry.id === 'f23')).toEqual(kept)
  const next = collapseProjection(state, closed, now + 1)
  const nextPlan = projectFolds(sessionView(next.state, now + 1, 5120), next.offer).find(plan => plan.tab === 'asks')!
  const opened = changeFolds([
    'second',
    'session',
    nextPlan,
    { ...place, folds: closed.folds, collapsed: closed.collapsed, collapses: closed.collapses },
    'toggle',
  ])
  expect(opened.folds).toEqual(['quiet'])
  expect(opened.collapsed).toEqual(['f23'])
  expect(opened.collapses).toEqual([kept])
  expect(state).toEqual(original)
  expect(place.collapsed).toEqual(['f23'])
})

for (const oversized of ['count', 'bytes']) {
  test(`Fold all refuses oversized ${oversized} without changing saved preferences`, () => {
    const rows = Array.from({ length: oversized === 'count' ? 257 : 64 }, (_, index) => `i${index + 1}`)
    const value = JSON.stringify({
      at: 1000,
      ...(oversized === 'bytes' ? { untimedUrl: 'https://example.test/' + 'x'.repeat(2048) } : {}),
    })
    const plan = {
      tab: 'asks',
      statusFolds: [],
      openAtFirst: [],
      rows,
      records: rows.map(id => ({ id, value })),
    }
    const place = {
      id: 'session',
      name: 'Fixture',
      tab: 'asks',
      asksExpanded: '',
      findsExpanded: '',
      prsExpanded: '',
      asksTop: 0,
      findsTop: 0,
      statusTop: 0,
      prsTop: 0,
      leftAt: 0,
      reply: '',
      options: [],
      folds: ['issue'],
      collapsed: [],
      collapses: [],
    }
    const result = changeFolds(['s', 'session', plan, place, 'close'])
    expect(result.error).not.toBe('')
    expect(result.folds).toEqual(place.folds)
    expect(result.collapsed).toEqual(place.collapsed)
    expect(result.collapses).toEqual(place.collapses)
  })
}

test('render revisions ignore collapse capture time but include visible content', () => {
  const before = { title: 'Work', actions: [{ label: 'Fold', collapse: JSON.stringify({ at: 1 }) }] }
  const recaptured = { ...before, actions: [{ label: 'Fold', collapse: JSON.stringify({ at: 2 }) }] }
  expect(renderVersion(recaptured)).toBe(renderVersion(before))
  expect(renderVersion({ ...before, title: 'New work' })).not.toBe(renderVersion(before))
})

test('stop banners offer Resume only with the advertised capability and expose pending or failed delivery', async () => {
  const state = fixtureSession(1000)
  state.stop = { kind: 'api-error', apiError: null, detail: 'overloaded', resets: null, at: 999 }
  state.presence.isTurnRunning = false
  const allowed = new Map()
  const hidden = await projectBanners(state, state, 'claude-code', null, binding, [], new Map(), allowed)
  expect(hidden[0]?.key).toBe('')
  expect(allowed.size).toBe(0)
  const ready = await projectBanners(state, state, 'claude-code', null, binding, ['resume'], new Map(), allowed)
  expect(ready[0]).toMatchObject({ title: 'Stopped', label: 'Resume', disabled: false })
  expect(allowed.get(ready[0]!.key).press).toEqual({ action: 'resume', id: 'session' })
  state.lastActions.session = {
    kind: 'handoff',
    action: 'resume',
    text: 'Resume',
    at: 1000,
    turnsStarted: state.presence.turnsStarted,
    delivery: { state: 'queued', message: 'Continue' },
  }
  const waiting = await projectBanners(state, state, 'claude-code', null, binding, ['resume'], new Map(), new Map())
  expect(waiting[0]).toMatchObject({ label: 'Resuming…', disabled: true })
  state.lastActions.session.delivery = { state: 'unconfirmed', message: 'Continue' }
  const unconfirmed = await projectBanners(state, state, 'claude-code', null, binding, ['resume'], new Map(), new Map())
  expect(unconfirmed[0]).toMatchObject({ label: 'Resume', disabled: false })
  expect(unconfirmed[0]?.body).toContain('Not confirmed')
  state.lastActions.session.delivery = { state: 'unconfirmed', message: 'Continue', id: 'd1' }
  const attempt = { text: 'Continue', press: null, at: 1000, row: 'session', queuedId: null, pressedAt: 1000 }
  state.sent = [{ ...attempt, deliveryId: 'd1', phase: 'attempting' }]
  const sending = await projectBanners(state, state, 'claude-code', null, binding, ['resume'], new Map(), new Map())
  expect(sending[0]).toMatchObject({ label: 'Resuming…', disabled: true })
  expect(sending[0]?.body).not.toContain('Not confirmed')
  state.sent = []
  state.lastActions.session.delivery = { state: 'failed', reason: 'Host refused delivery' }
  const failed = await projectBanners(state, state, 'claude-code', null, binding, ['resume'], new Map(), new Map())
  expect(failed[0]?.disabled).toBe(false)
  expect(failed[0]?.body).toContain('Host refused delivery')
  if (state.stop) state.stop.kind = 'sign-in'
  const signIn = await projectBanners(state, state, 'claude-code', null, binding, ['resume'], new Map(), new Map())
  expect(signIn).toHaveLength(1)
  expect(signIn[0]).toMatchObject({ id: 'signed-out', title: 'Not signed in.', key: '' })
  expect(signIn[0]?.body).toContain('/login')
  const codexSignIn = await projectBanners(state, state, 'codex', null, binding, ['resume'], new Map(), new Map())
  expect(codexSignIn[0]?.body).toContain('Sign in to Codex')
})

test('tasks with result options project result buttons in shared order without Done', async () => {
  const now = Date.now()
  const state = fixtureSession(now)
  const task = state.ledger.items.find(item => item.kind === 'task')!
  task.options = ['Hola', 'Hello']
  const view = sessionView(state, now, 1000)
  const allowed = new Map<string, AllowedAction>()
  const groups = projectRowGroups(binding, view, new Map([[task.id, await remoteRowDigest(state, task.id)]]), allowed)
  const row = groups.askGroups.flatMap(group => group.rows).find(r => r.id === task.id)!
  expect(row.hasTree).toBe(true)
  const results = row.options.map(option => option.label)
  expect(results.slice(-2)).toEqual(['Hola', 'Hello'])
  expect(row.options.map(option => option.button)).toEqual(row.shownActions.slice(0, results.length))
  const labels = row.shownActions.map(action => action.label)
  expect(labels.indexOf('Hola')).toBeGreaterThanOrEqual(0)
  expect(labels.indexOf('Hello')).toBe(labels.indexOf('Hola') + 1)
  expect(labels.indexOf('Reply')).toBe(labels.indexOf('Hello') + 1)
  expect(labels).not.toContain('Done')
})
