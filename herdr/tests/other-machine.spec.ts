import { expect, test } from 'bun:test'

import type { Item, Session } from '../../types'
import { localEffects, NO_SESSION_PRS } from '../../core/domain/help-steps'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { readSession } from '../../core/remote/herdr-read'
import { demoSession } from '../../core/view/demo'
import { rowVersion } from '../../core/domain/preconditions'
import { finishedResult } from '../../core/runtime/press-effects'
import { applyPress } from '../../core/view/press-reducer'
import { allRows } from '../../core/view/rows'
import { NO_HOLDS } from '../../core/view/timing'
import { rowFeedbackText } from '../../core/view/feedback'
import { resultLine } from '../src/out'
import { readView } from '../src/screen'
import { AGENT, NOW } from './fixtures'

const helps: Item['helps'] = [
  { kind: 'open', path: 'docs/plan.md' },
  { kind: 'link', url: 'http://app.localhost:3000/', name: 'Dev server' },
  { kind: 'link', url: 'https://example.com/spec', name: 'Spec' },
  { kind: 'link', url: 'x-apple.systempreferences:com.apple.preference.security', name: null },
]

function sessionWithHelps(lastActions: Session['lastActions'] = {}) {
  const s = demoSession(NOW, AGENT)
  const items = s.ledger.items.map(i => (i.id === 'd11' ? { ...i, helps, previewPage: '/srv/previews.html' } : i))

  return { ...s, ledger: { ...s.ledger, items }, lastActions: { ...s.lastActions, ...lastActions } }
}

function rowOn(machine: string | null, s = sessionWithHelps(), isOlderHost = false) {
  const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: NOW }
  const { recordsLookCopies: _recorded, ...envelope } = herdrEnvelope({ ...source, projectFolder: '/work/app' }, s)
  const read = readSession(JSON.stringify(isOlderHost ? envelope : { ...envelope, recordsLookCopies: true }))
  if (read.is !== 'read') throw new Error('the envelope did not read')
  const row = allRows(readView(read, NOW, NO_HOLDS, {}, machine)).find(r => r.id === 'd11')
  if (!row) throw new Error('no row d11')

  return row
}

const localLabels = (row: ReturnType<typeof rowOn>) =>
  row.actions.filter(a => a.kind === 'local').map(a => [a.label, a.press.action === 'step' ? a.press.label : null])

test('a session on another machine opens its files and previews, and copies the loopback links and app links that would open there', () => {
  const row = rowOn('box')

  expect(localLabels(row)).toEqual([
    ['Open previews', null],
    ['Open plan.md', 'Open plan.md'],
    ['Copy link to Dev server', 'Open Dev server'],
    ['Open Spec', 'Open Spec'],
    ['Copy link to System Settings', 'Open System Settings'],
  ])
  expect(localEffects(row, { action: 'step', step: 0 })).toEqual([
    { kind: 'open', target: 'docs/plan.md', name: 'plan.md' },
  ])
  expect(localEffects(row, { action: 'step', step: 3 })).toEqual([
    {
      kind: 'copy',
      text: 'x-apple.systempreferences:com.apple.preference.security',
      name: 'link to System Settings',
      isCommand: false,
    },
  ])
  expect(localEffects(row, { action: 'previews' })).toEqual([
    { kind: 'open', target: '/srv/previews.html', name: 'previews', shows: ['/demo/pinch.png', '/demo/flick.png'] },
  ])
  expect(localLabels(rowOn(null))).toEqual([
    ['Open previews', null],
    ['Open plan.md', 'Open plan.md'],
    ['Open Dev server', 'Open Dev server'],
    ['Open Spec', 'Open Spec'],
    ['Open System Settings', 'Open System Settings'],
  ])
})

test('the row names the copy the look made when its host predates the recorded copies', () => {
  const s = sessionWithHelps()
  const step = rowOn('box').actions.find(a => a.press.action === 'step' && a.press.label === 'Open Dev server')
  if (step?.press.action !== 'step') throw new Error('no step on row d11')
  const ctx = {
    now: NOW,
    turnsStarted: 0,
    sessionPrs: NO_SESSION_PRS,
    holdMs: 0,
    localPressId: 'p1',
    comparePage: '',
    compareInBackground: false,
  }
  const applied = applyPress(s.ledger, s.lastActions.d11, step.press, ctx)
  if ('stale' in applied || !applied.last) throw new Error('the host did not apply the press')

  expect(applied.effects).toMatchObject([{ kind: 'open', name: 'Dev server' }])
  const feedback = rowOn('box', sessionWithHelps({ d11: applied.last }), true).feedback
  expect(feedback?.is === 'local' && feedback.result.parts.map(p => [p.kind, p.name])).toEqual([
    ['copy', 'link to Dev server'],
  ])
})

test('an open pressed on the machine the session runs on reads as an open, unless its host predates the recorded copies', () => {
  const s = sessionWithHelps()
  const step = rowOn(null).actions.find(a => a.press.action === 'step' && a.press.label === 'Open Dev server')
  if (step?.press.action !== 'step') throw new Error('no step on row d11')
  const ctx = {
    now: NOW,
    turnsStarted: 0,
    sessionPrs: NO_SESSION_PRS,
    holdMs: 0,
    localPressId: 'p1',
    comparePage: '',
    compareInBackground: false,
  }
  const applied = applyPress(s.ledger, s.lastActions.d11, step.press, ctx)
  if ('stale' in applied || !applied.last?.result) throw new Error('the host did not apply the press')
  const opened = { ...applied.last, result: finishedResult(applied.last.result, [null], NOW) }
  const partsOf = (isOlderHost: boolean) => {
    const feedback = rowOn('box', sessionWithHelps({ d11: opened }), isOlderHost).feedback

    return feedback?.is === 'local' && feedback.result.parts.map(p => [p.kind, p.name])
  }

  expect(partsOf(false)).toEqual([['open', 'Dev server']])
  expect(partsOf(true)).toEqual([['copy', 'link to Dev server']])
})

test('a command copied for a session on another machine says to run it on that machine', () => {
  const base = sessionWithHelps()
  const terminal: Item['helps'] = [{ kind: 'terminal', command: 'npm login', name: null }]
  const items = base.ledger.items.map(i => (i.id === 'd11' ? { ...i, helps: terminal } : i))
  const s = { ...base, ledger: { ...base.ledger, items } }
  const step = rowOn('box', s).actions.find(a => a.press.action === 'step')
  if (step?.press.action !== 'step') throw new Error('no step on row d11')
  const ctx = {
    now: NOW,
    turnsStarted: 0,
    sessionPrs: NO_SESSION_PRS,
    holdMs: 0,
    localPressId: 'p1',
    comparePage: '',
    compareInBackground: false,
  }
  const applied = applyPress(s.ledger, s.lastActions.d11, step.press, ctx)
  if ('stale' in applied || !applied.last?.result) throw new Error('the host did not apply the press')
  const result = finishedResult(applied.last.result, [null], NOW)
  const copied = { ...s, lastActions: { ...s.lastActions, d11: { ...applied.last, result } } }

  expect(rowFeedbackText(rowOn('box', copied), 'herdr')).toBe('✓ Copied npm login. Run it on box.')
  expect(rowFeedbackText(rowOn(null, copied), 'herdr')).toBe('✓ Copied npm login. Run it in Terminal.')
  expect(resultLine(result, 'box').text).toBe('✓ Copied npm login. Run it on box.')
})

test('a row’s version is the one its host hashes from the session as it saved it, in a form this build converts', () => {
  const s = demoSession(NOW, AGENT)
  const oldStep = { kind: 'terminal' as const, command: 'On Mac B: npm login', name: 'Sign in' }
  const saved = {
    ...s,
    ledger: { ...s.ledger, items: s.ledger.items.map(i => (i.id === 'd11' ? { ...i, helps: [oldStep] } : i)) },
  }
  const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: NOW }
  const text = JSON.stringify(herdrEnvelope(source, saved))
  const read = readSession(text)
  if (read.is !== 'read') throw new Error('the envelope did not read')
  const hostSession = (JSON.parse(text) as { session: Session }).session

  expect(readView(read, NOW, NO_HOLDS, {}, null).drawnVersions.rows.d11).toBe(rowVersion(hostSession, 'd11'))
})
