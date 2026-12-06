import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { startHerdrFile } from '../core/remote/herdr-app'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { recorded } from '../core/runtime/session-presses'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { fakeHost } from './session-fake-host'
import { memoryViewerStores } from '../core/runtime/remote-viewers'
import { memoryCommandStore } from './memory-command-store'

const HOLDS = { replies: {}, discarded: {}, shownSince: null, listInput: null }

test('a step press a Herdr look on another machine ran as a copy is saved as that copy, and the host opens nothing', async () => {
  const { host: base, performed } = fakeHost(async () => null)
  const host = {
    ...base,
    viewers: memoryViewerStores().of('s1', () => undefined),
    commands: memoryCommandStore(),
    readDurable: () => base.read(),
  }
  await host.update(s => {
    const { state } = recorded(CLAUDE_CODE, s, 'record', { kind: 'task', ask: 'Read the plan' }, 1, TOOL_FIELDS, null)
    const items = state.ledger.items.map(i => ({ ...i, helps: [{ kind: 'open' as const, path: 'docs/plan.md' }] }))

    return { ...state, ledger: { ...state.ledger, items } }
  })
  const [row] = (await host.read()).ledger.items
  if (!row) throw new Error('The task was not recorded.')
  const copy = { kind: 'copy' as const, name: 'path to plan.md', isCommand: false }

  await startHerdrFile(
    host,
    {
      format: 1,
      id: 'p1',
      pressedAt: await host.now(),
      press: { action: 'step', id: row.id, step: 0, label: 'Open plan.md' },
      holds: HOLDS,
      result: { error: null, parts: [copy] },
    },
    's1',
  )

  const s = await host.read()
  expect([s.lastHerdrPress, s.lastActions[row.id]?.result?.parts, performed]).toEqual([
    { id: 'p1', outcome: 'applied' },
    [{ ...copy, error: null }],
    [],
  ])
})
