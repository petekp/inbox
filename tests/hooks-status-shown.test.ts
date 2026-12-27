import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { isSubjectSeen, LOOK_MIN_MS } from '../core/domain/status-children'
import type { SessionStatus } from '../types'
import { w, world } from './hooks-world'
import { PANE } from './hooks-helpers'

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
  const look = await desktopLook($, on, 12)

  expect(look.lastLookAt).toBe(1_000_000 + LOOK_MIN_MS)
  expect(look.seen).toEqual(look.ids.slice(0, 2))
})

test('a look at a desktop Status that fits the pane’s window counts every subject as seen', async ($, on) => {
  const look = await desktopLook($, on, 400)

  expect(look.seen).toEqual(look.ids)
})

test('a look at the terminal Status that showed a named fold counts as seen the work it names, and not the work it only counts', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const names = ['One', 'Two', 'Three', 'Four', 'Five']
  w.statusReply = [
    ...names.map(name => `NEW: working | ${name} | under way`),
    ...names.map((_, n) => `DONE: s${n + 1} | merged`),
  ].join('\n')
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Done.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 400 } } })
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await pane.press({ key: 'tab-key-needsYou' })
  await clock.settle()

  const o = seen as unknown as SessionStatus
  expect(o.subjects.filter(x => !isSubjectSeen(o, x))).toHaveLength(1)
})

test('a look at the terminal Status counts as seen only the subjects whose first line was in the pane’s window, at any of its scrolls', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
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
    $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset, bodyRows: 12 } } })
  const top = await mountAt(0)
  await top.press({ key: 'tab-key-overview' })
  await clock.settle()
  await top.unmount()
  const scrolled = await mountAt(30)
  await clock.advance(LOOK_MIN_MS)
  await scrolled.press({ key: 'tab-key-needsYou' })
  await clock.settle()

  const o = seen as unknown as SessionStatus
  const inWindow = [0, 1, 8, 9, 10, 11].map(n => o.subjects[n]!.id)
  expect(o.lastLookAt).toBe(1_000_000 + LOOK_MIN_MS)
  expect(o.subjects.filter(x => isSubjectSeen(o, x)).map(x => x.id)).toEqual(inWindow)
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

const seenUnderHead = async ($: Engine, on: On, description: string, bodyRows: number) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  w.statusReply = [
    `HEAD: Building it | ${description}`,
    ...Array.from({ length: 40 }, (_, n) => `NEW: working | Piece ${n + 1} | under way`),
  ].join('\n')
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Started.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 64, scroll: { offset: 0, bodyRows } } })
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await pane.press({ key: 'tab-key-needsYou' })
  await clock.settle()
  const o = seen as unknown as SessionStatus

  return o.subjects.filter(x => isSubjectSeen(o, x)).map(x => x.id)
}
const ONE_LINE_DESCRIPTION = 'Building the command that greets a person by the name they'

test('in the terminal, a Status head description that fills one line from the mark column counts as one line, so the first subject under it counts as seen', async ($, on) => {
  expect(await seenUnderHead($, on, ONE_LINE_DESCRIPTION, 12)).toEqual(['s1'])
})

const seenAfterLook = async ($: Engine, on: On, surface: 'terminal' | 'desktop', isFoldOpened: boolean) => {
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
    'NEW: queued | Demo script | outline not started',
    'NEW: working | Dark mode | toggle drawn',
    'GOAL: Import ready to demo | done Parsing works; working Errors explained; queued Demo script',
    'SERVES: s2 | m3',
    'SERVES: s3 | m3',
    'NEW: working | Fonts | being picked',
    'NEW: working | Icons | being drawn',
    'SERVES: s4 | m3',
    'SERVES: s5 | m3',
    'DONE: s2 | Demo script',
    'DONE: s3 | toggle ships',
    'DONE: s4 | fonts picked',
    'DONE: s5 | icons drawn',
  ].join('\n')
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Done.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 400 } } })
  const showTab = (tab: string) =>
    surface === 'terminal' ? pane.press({ key: `tab-key-${tab}` }) : pane.post({ tab }, { in: 'tabs' })
  await showTab('overview')
  await clock.settle()
  const foldKey = 'fold-status-finished-work'
  if (isFoldOpened && surface === 'terminal') await pane.press({ key: foldKey })
  if (isFoldOpened && surface === 'desktop') await pane.post({ isUnfolded: true }, { in: foldKey })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await showTab('needsYou')
  await clock.settle()
  const o = seen as unknown as SessionStatus

  return o.subjects.filter(x => isSubjectSeen(o, x)).map(x => x.id)
}

test('a look at the terminal Status counts finished work as seen once the line that folds it was open', async ($, on) => {
  expect(await seenAfterLook($, on, 'terminal', true)).toEqual(expect.arrayContaining(['s2', 's3', 's4', 's5']))
})

test('a look at the terminal Status with the line of finished work shut counts none of that work as seen', async ($, on) => {
  expect(await seenAfterLook($, on, 'terminal', false)).toEqual(['s1'])
})

test('a look at the desktop Status counts finished work as seen once the line that folds it was open', async ($, on) => {
  expect(await seenAfterLook($, on, 'desktop', true)).toEqual(expect.arrayContaining(['s2', 's3', 's4', 's5']))
})

test('a look at the desktop Status with the line of finished work shut counts none of that work as seen', async ($, on) => {
  expect(await seenAfterLook($, on, 'desktop', false)).toEqual(['s1'])
})
