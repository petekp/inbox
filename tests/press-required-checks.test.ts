import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { startHerdrFile } from '../core/remote/herdr-app'
import { startLocalPress } from '../core/remote/local-press'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { rowVersion } from '../core/domain/preconditions'
import type { Precondition } from '../core/domain/preconditions'
import type { RowPress } from '../core/domain/presses'
import type { LocalPressOutcome } from '../core/domain/session-tree'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { memoryViewerStores } from '../core/runtime/remote-viewers'
import { recorded } from '../core/runtime/session-presses'
import type { PrPress } from '../core/view/pr-press'
import { memoryCommandStore } from './memory-command-store'
import { fakeHost } from './session-fake-host'
import { BLOCKED_PR, FIX_REF } from './session-helpers'

const HOLDS = { replies: {}, discarded: {}, shownSince: null, listInput: null }
const HEAD: Precondition = { kind: 'pr-head-sha', ref: FIX_REF, sha: 'a1' }

async function askedHost() {
  const fake = fakeHost(async () => null)
  const host = {
    ...fake.host,
    viewers: memoryViewerStores().of('s1', () => undefined),
    commands: memoryCommandStore(),
    readDurable: () => fake.host.read(),
  }
  await host.update(s => {
    const ask = { kind: 'question', ask: 'Which cache?', options: ['Redis', 'Postgres'] }
    const { state } = recorded(CLAUDE_CODE, s, 'record', ask, 1, TOOL_FIELDS, null)
    const pr = { ...BLOCKED_PR, headSha: 'a1', fetchedAt: 1 }

    return {
      ...state,
      ledger: { ...state.ledger, prs: [FIX_REF] },
      prViews: { ...state.prViews, views: { [FIX_REF]: pr } },
    }
  })
  const s = await host.read()
  const row = s.ledger.items[0]
  if (!row) throw new Error('The question was not recorded.')
  const version: Precondition = { kind: 'row-version', row: row.id, version: rowVersion(s, row.id) }

  return { host, delivered: fake.delivered, id: row.id, version }
}

type Asked = Awaited<ReturnType<typeof askedHost>>
type Case = { press: RowPress | PrPress; when: Precondition[] | undefined; result?: { error: null } }

const unchecked = ({ id, version }: Asked): Case[] => [
  { press: { action: 'answer', id, option: 'Redis' }, when: undefined },
  { press: { action: 'answer', id, option: 'Redis' }, when: [HEAD] },
  { press: { action: 'answer', id, option: 'Redis' }, when: undefined, result: { error: null } },
  { press: { action: 'type', id, text: 'Use Redis' }, when: [] },
  { press: { action: 'type', id, text: 'Use Redis' }, when: [{ ...version, row: 'i99' } as Precondition] },
  { press: { action: 'type', id: 'goal', text: 'Ship it' }, when: undefined },
  { press: { action: 'pr-merge', ref: FIX_REF }, when: undefined },
  { press: { action: 'pr-merge', ref: FIX_REF }, when: [version] },
  { press: { action: 'pr-merge', ref: FIX_REF }, when: [{ ...HEAD, ref: 'acme/app#99' } as Precondition] },
]

const fileOf = (c: Case, pressedAt: number) => ({ format: 1 as const, id: 'p1', pressedAt, holds: HOLDS, ...c })

test('an answer, a reply or a merge in the Herdr press folder is refused when it names no version of what it presses', async () => {
  for (const c of unchecked(await askedHost())) {
    const { host, delivered } = await askedHost()
    const before = await host.read()
    await startHerdrFile(host, fileOf(c, await host.now()), 's1')
    const after = await host.read()

    expect([after.lastHerdrPress?.outcome, delivered, after.ledger, after.lastActions]).toEqual([
      'refused',
      [],
      before.ledger,
      before.lastActions,
    ])
  }
})

test('an answer, a reply or a merge in the local press folder is refused when it names no version of what it presses', async () => {
  for (const c of unchecked(await askedHost())) {
    const { host, delivered } = await askedHost()
    const before = await host.read()
    const outcomes: LocalPressOutcome['outcome'][] = []
    await startLocalPress(host, fileOf(c, await host.now()), (_, o) => void outcomes.push(o.outcome))
    const after = await host.read()

    expect([outcomes, delivered, after.ledger]).toEqual([['refused'], [], before.ledger])
  }
})

test('an answer and a reply that name their row’s version are applied from both press folders', async () => {
  const presses = (id: string): RowPress[] => [
    { action: 'answer', id, option: 'Redis' },
    { action: 'type', id, text: 'Use Redis' },
  ]
  for (const index of [0, 1]) {
    const herdr = await askedHost()
    const local = await askedHost()
    const pressOf = (asked: Asked): Case => {
      const press = presses(asked.id)[index]
      if (!press) throw new Error('no press')
      return { press, when: [asked.version] }
    }
    const outcomes: LocalPressOutcome['outcome'][] = []
    await startHerdrFile(herdr.host, fileOf(pressOf(herdr), await herdr.host.now()), 's1')
    await startLocalPress(
      local.host,
      fileOf(pressOf(local), await local.host.now()),
      (_, o) => void outcomes.push(o.outcome),
    )

    expect([(await herdr.host.read()).lastHerdrPress?.outcome, outcomes]).toEqual(['applied', ['applied']])
    for (const { host, id } of [herdr, local]) expect((await host.read()).lastActions[id]).toBeDefined()
  }
})
