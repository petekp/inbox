import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { Run } from '../core/domain/gh'
import { openTarget } from '../core/domain/open-targets'
import type { PathProbe } from '../core/domain/open-targets'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { press } from '../core/runtime/host-press'
import { recorded } from '../core/runtime/session-presses'
import { NO_HOLDS } from '../core/view/timing'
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
