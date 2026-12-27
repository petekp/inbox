import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { Run } from '../core/domain/gh'
import { openTarget } from '../core/domain/open-targets'
import type { PathProbe } from '../core/domain/open-targets'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { NO_SESSION_PRS } from '../core/domain/help-steps'
import type { RowPress } from '../core/domain/presses'
import { press } from '../core/runtime/host-press'
import { recorded } from '../core/runtime/session-presses'
import { demoSession } from '../core/view/demo'
import { pressed } from '../core/view/pressed'
import { allRows } from '../core/view/rows'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import { fakeHost } from './session-fake-host'

const NO_FILES: PathProbe = { stat: async () => null, isExecutable: async () => false }

test('openTarget opens web links and links that open an app, and reads any other target as a path', async () => {
  const ran: string[][] = []
  const run: Run = async args => {
    ran.push(args)
    return { code: 0, stdout: '', stderr: '' }
  }

  expect(await openTarget(run, NO_FILES, 'http://localhost:3000/app', '/repo', '/home')).toBeNull()
  expect(await openTarget(run, NO_FILES, 'https://github.com/acme/greet/pull/12', '/repo', '/home')).toBeNull()
  expect(await openTarget(run, NO_FILES, 'vscode://file/repo/a.ts', '/repo', '/home')).toBeNull()
  expect(
    await openTarget(run, NO_FILES, 'x-apple.systempreferences:com.apple.preference.security', '/', '/'),
  ).toBeNull()
  expect(await openTarget(run, NO_FILES, 'localhost:3000', '/repo', '/home')).toBe('it no longer exists')
  expect(ran).toEqual([
    ['open', 'http://localhost:3000/app'],
    ['open', 'https://github.com/acme/greet/pull/12'],
    ['open', 'vscode://file/repo/a.ts'],
    ['open', 'x-apple.systempreferences:com.apple.preference.security'],
  ])
})

test('startPress ignores non-finite pressedAt values and recordItem enforces runtime preview length limit', async () => {
  const { host } = fakeHost(async () => null)
  await host.update(
    async s =>
      recorded(
        CLAUDE_CODE,
        s,
        'record',
        { kind: 'question', ask: 'Ship it?', options: ['Yes', 'No'] },
        1,
        TOOL_FIELDS,
        null,
      ).state,
  )
  const item = (await host.read()).ledger.items[0]!
  const outcome = await press(
    host,
    { action: 'answer', id: item.id, option: 'Yes' },
    false,
    NO_HOLDS,
    undefined,
    [],
    Number.NaN,
  )
  expect(outcome.error).toBeNull()
  expect((await host.read()).lastActions[item.id]?.at).toBeGreaterThan(0)

  const tooLong = recorded(
    CLAUDE_CODE,
    await host.read(),
    'record',
    {
      kind: 'question',
      ask: 'Which layout?',
      options: ['A', 'B'],
      previews: [`https://example.com/${'a'.repeat(4000)}`],
    },
    10,
    TOOL_FIELDS,
    null,
  )
  expect(tooLong.result).toStartWith('Not recorded: item 1 of previews has')
})

test('a settled row keeps the time its age counted from while it was open, from an earlier press or its arrival, and once its message has left', () => {
  const at = 1_700_000_000_000
  const s = demoSession(at, 'Claude')
  const arrivedAt = allRows(sessionView(s, at, SETTLED_MS)).find(r => r.id === 'd11')?.at
  const pressedAt = (from: typeof s, p: RowPress, now: number): typeof s => {
    const ctx = {
      now,
      turnsStarted: from.presence.turnsStarted,
      sessionPrs: NO_SESSION_PRS,
      holdMs: SETTLED_MS,
      comparePage: '',
      compareInBackground: false,
    }
    const result = pressed(from.ledger, from.lastActions.d11, p, ctx)
    if ('stale' in result) throw new Error(`The ${p.action} press was stale`)

    return {
      ...from,
      ledger: result.ledger,
      lastActions: result.last ? { ...from.lastActions, d11: result.last } : from.lastActions,
    }
  }
  const openAgeAtOf = (from: typeof s) => {
    const row = allRows(sessionView(from, at + 60_100, SETTLED_MS, { ...NO_HOLDS, shownSince: at })).find(
      r => r.id === 'd11',
    )
    expect(row?.state.is).toBe('settled')

    return row?.openAgeAt
  }
  const explainedAt = at + 1_000
  const explained = pressedAt(s, { action: 'explain', id: 'd11' }, explainedAt)
  const answer: RowPress = { action: 'answer', id: 'd11', option: 'Pinch' }
  const answered = pressedAt(explained, answer, at + 60_000)
  const last = answered.lastActions.d11
  if (!last) throw new Error('The answer saved no press')
  const sent = {
    ...answered,
    lastActions: {
      ...answered.lastActions,
      d11: { ...last, delivery: { state: 'queued' as const, message: 'Pinch' } },
    },
  }

  expect(openAgeAtOf(answered)).toBe(explainedAt)
  expect(openAgeAtOf(sent)).toBe(explainedAt)
  expect(openAgeAtOf(pressedAt(explained, { action: 'dismiss', id: 'd11' }, at + 60_000))).toBe(explainedAt)
  expect(openAgeAtOf(pressedAt(s, answer, at + 60_000))).toBe(arrivedAt)
})
