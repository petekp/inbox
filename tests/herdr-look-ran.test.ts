import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { stepsOf, NO_SESSION_PRS } from '../core/domain/help-steps'
import { lastThere } from '../core/view/other-machine-last'
import { localLast, pendingResult } from '../core/view/pressed'
import { emptySession } from '../core/view/session-files'
import { startHerdrFile } from '../core/remote/herdr-app'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { recorded } from '../core/runtime/session-presses'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { fakeHost } from './session-fake-host'
import { memoryViewerStores } from '../core/runtime/remote-viewers'
import { memoryCommandStore } from './memory-command-store'

const HOLDS = { replies: {}, discarded: {}, shownSince: null, listInput: null }

test('a step press a Herdr look on another machine ran is saved as what it ran, and the host opens nothing', async () => {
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
  const page = { kind: 'open' as const, name: 'plan.html', isCommand: false, lacks: 'some' as const }

  await startHerdrFile(
    host,
    {
      format: 1,
      id: 'p1',
      pressedAt: await host.now(),
      press: { action: 'step', id: row.id, step: 0, label: 'Open plan.md' },
      holds: HOLDS,
      result: { error: null, parts: [copy, page] },
    },
    's1',
  )

  const s = await host.read()
  expect([s.lastHerdrPress, s.lastActions[row.id]?.result?.parts, performed]).toEqual([
    { id: 'p1', outcome: 'applied' },
    [copy, page].map(part => ({ ...part, error: null })),
    [],
  ])
})

test('lastThere rewrites a step open result on a pre-0.9.2 host even when a non-local press preceded it', () => {
  const { state } = recorded(
    CLAUDE_CODE,
    emptySession(),
    'record',
    { kind: 'task', ask: 'Read the plan' },
    1,
    TOOL_FIELDS,
    null,
  )
  const baseRow = state.ledger.items[0]!
  const item = { ...baseRow, helps: [{ kind: 'open' as const, path: 'docs/plan.md' }] }
  const otherMachine = { name: 'box-2', machine: 'box-2', projectFolder: null, recordsLookCopies: false }
  const steps = stepsOf(item, NO_SESSION_PRS, otherMachine)
  const explain = { kind: 'handoff' as const, action: 'explain', text: 'Explain', at: 100 }
  const openPending = pendingResult([{ kind: 'open', target: 'docs/plan.md', name: 'plan.md' }], 200, 'p2')
  const savedLast = localLast(explain, { action: 'step-0', text: 'Open plan.md' }, openPending)

  const rewritten = lastThere(savedLast, { item, steps, otherMachine })
  expect(rewritten?.result?.parts).toEqual([{ kind: 'copy', name: 'path to plan.md', isCommand: false, error: null }])
})
