import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { isSubjectSeen, LOOK_MIN_MS } from '../core/domain/status-children'
import type { SessionStatus } from '../types'
import { w, world } from './hooks-world'
import { PANE } from './hooks-helpers'

const SHOWN_WITHOUT_GOAL = 6

const desktopLook = async ($: Engine, on: On, bodyRows: number) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'desktop', isInteractive: true })
  w.statusReply = Array.from({ length: 40 }, (_, n) => `NEW: working | Piece ${n + 1} | under way`).join('\n')
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Started.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount({
    ...PANE,
    surface: 'desktop',
    props: { ...PANE.props, scroll: { offset: 0, bodyRows } },
  })
  await pane.post({ tab: 'overview' }, { in: 'tabs' })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await pane.post({ tab: 'needsYou' }, { in: 'tabs' })
  await clock.settle()
  const o = seen as unknown as SessionStatus

  return {
    lastLookAt: o.lastLookAt,
    seen: o.subjects.filter(x => isSubjectSeen(o, x)).map(x => x.id),
    ids: o.subjects.map(x => x.id),
  }
}

test('a look at the desktop Status counts as seen only the first subjects, whose rows were surely in the pane’s window', async ($, on) => {
  const look = await desktopLook($, on, 20)

  expect(look.lastLookAt).toBe(1_000_000 + LOOK_MIN_MS)
  expect(look.seen).toEqual(look.ids.slice(0, 2))
})

test('a look at a desktop Status that fits the pane’s window counts as seen every subject it drew, and none behind a shut fold', async ($, on) => {
  const look = await desktopLook($, on, 400)

  expect(look.ids).toHaveLength(40)
  expect(look.seen).toEqual(look.ids.slice(0, SHOWN_WITHOUT_GOAL))
})

const terminalSeen = async ($: Engine, on: On, release: string) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.engineVersion = release
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  w.statusReply = Array.from({ length: 40 }, (_, n) => `NEW: working | Piece ${n + 1} | under way`).join('\n')
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Started.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const mountAt = (offset: number) =>
    $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset, bodyRows: 24 } } })
  const top = await mountAt(0)
  await top.press({ key: 'tab-key-overview' })
  await clock.settle()
  await top.press({ key: 'fold-status-more-open' })
  await clock.settle()
  await top.unmount()
  const scrolled = await mountAt(50)
  await clock.advance(LOOK_MIN_MS)
  await scrolled.press({ key: 'tab-key-needsYou' })
  await clock.settle()

  const o = seen as unknown as SessionStatus
  expect(o.lastLookAt).toBe(1_000_000 + LOOK_MIN_MS)

  return o.subjects.flatMap((x, at) => (isSubjectSeen(o, x) ? [at] : []))
}

const from = (first: number, end: number) => Array.from({ length: end - first }, (_, n) => first + n)

test('a look at the terminal Status counts as seen only the subjects whose first line was in the pane’s window, at any of its scrolls', async ($, on) => {
  expect(await terminalSeen($, on, '2.1.336')).toEqual([...from(0, 5), ...from(18, 30)])
})

test('where the terminal’s tabs stay in place, a look counts as seen only the subjects whose first line was under them', async ($, on) => {
  expect(await terminalSeen($, on, '2.1.337')).toEqual([...from(0, 5), ...from(19, 29)])
})

test('a Status created while the pane already shows the Status page records a look once the page is hidden after five seconds', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'desktop', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.post({ tab: 'overview' }, { in: 'tabs' })
  await clock.settle()
  w.statusReply = 'NEW: working | Piece 1 | under way'
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Started.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await pane.post({ tab: 'needsYou' }, { in: 'tabs' })
  await clock.settle()

  expect((seen as SessionStatus).lastLookAt).not.toBeNull()
})

const isFinishedStepSeen = async ($: Engine, on: On, surface: 'terminal' | 'desktop', isFoldOpened: boolean) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface, isInteractive: true })
  w.statusReply = [
    'NEW: working | CSV import | bad rows skipped',
    'GOAL: Import ready to demo | done Parsing works; working Errors explained; queued Demo script',
  ].join('\n')
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Done.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 400 } } })
  const showTab = (tab: string) =>
    surface === 'terminal' ? pane.press({ key: `tab-key-${tab}` }) : pane.post({ tab }, { in: 'tabs' })
  await showTab('overview')
  await clock.settle()
  const foldKey = 'fold-status-steps-done'
  if (isFoldOpened && surface === 'terminal') await pane.press({ key: foldKey })
  if (isFoldOpened && surface === 'desktop') await pane.post({ isUnfolded: true }, { in: foldKey })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await showTab('needsYou')
  await clock.settle()
  const o = seen as unknown as SessionStatus
  const seenNames = o.milestones.filter(m => isSubjectSeen(o, m)).map(m => m.name)
  expect(seenNames).toEqual(expect.arrayContaining(['Errors explained', 'Demo script']))

  return seenNames.includes('Parsing works')
}

for (const surface of ['terminal', 'desktop'] as const)
  test(`a look at the ${surface} Status counts the open steps as seen, and a finished one only once its fold was open`, async ($, on) => {
    expect(await isFinishedStepSeen($, on, surface, true)).toBe(true)
  })

for (const surface of ['terminal', 'desktop'] as const)
  test(`a look at the ${surface} Status with the fold of finished steps shut leaves them unseen`, async ($, on) => {
    expect(await isFinishedStepSeen($, on, surface, false)).toBe(false)
  })
