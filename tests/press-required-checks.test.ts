import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { startHerdrFile } from '../core/remote/herdr-app'
import { startLocalPress } from '../core/remote/local-press'
import { startRemoteCommand } from '../core/remote/remote-commands'
import { NO_SESSION_PRS, stepsOf } from '../core/domain/help-steps'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { rowVersion } from '../core/domain/preconditions'
import type { Precondition } from '../core/domain/preconditions'
import type { RowPress } from '../core/domain/presses'
import type { LocalPressOutcome } from '../core/domain/session-tree'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { memoryViewerStores } from '../core/runtime/remote-viewers'
import { recorded } from '../core/runtime/session-presses'
import type { PrPress } from '../core/view/pr-press'
import { allRows } from '../core/view/rows'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import { memoryCommandStore } from './memory-command-store'
import type { Help, PrThread, PrView } from '../types'
import { fakeHost } from './session-fake-host'
import { BLOCKED_PR, FIX_REF } from './session-helpers'

const HOLDS = { replies: {}, discarded: {}, shownSince: null, listInput: null }
const READY_PR: PrView = {
  ...BLOCKED_PR,
  headSha: 'a1',
  mergeable: 'MERGEABLE',
  reviewDecision: 'APPROVED',
  checks: [],
}
const THREAD: PrThread = {
  id: 'waiting',
  author: 'sam',
  reply: null,
  isWaiting: true,
  isOutdated: false,
  isLinesChanged: false,
  path: 'src/a.ts',
  line: 4,
  body: 'Rename this.',
  url: 'https://github.com/acme/app/pull/12#discussion_r1',
  at: 5,
}
const RUN: Help = { kind: 'run', command: 'npm test', name: null }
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

    return {
      ...state,
      ledger: { ...state.ledger, prs: [FIX_REF] },
      prViews: { ...state.prViews, views: { [FIX_REF]: READY_PR } },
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

test('an answer, a reply or a merge that a file says already ran is refused, whatever checks it names', async () => {
  const ran = ({ id, version }: Asked): Case[] => {
    const changed = { ...version, version: '0' } as Precondition
    const moved = { ...HEAD, sha: 'b2' } as Precondition
    const cases: [Case['press'], Precondition[]][] = [
      [{ action: 'answer', id, option: 'Redis' }, [changed, version]],
      [{ action: 'type', id, text: 'Use Redis' }, [changed, version]],
      [{ action: 'pr-merge', ref: FIX_REF }, [moved, HEAD]],
    ]
    return cases.flatMap(([press, checks]) =>
      [undefined, ...checks.map(c => [c])].map(when => ({ press, when, result: { error: null } })),
    )
  }
  for (const c of ran(await askedHost())) {
    const { host, delivered } = await askedHost()
    const before = await host.read()
    const outcomes: LocalPressOutcome['outcome'][] = []
    await startHerdrFile(host, fileOf(c, await host.now()), 's1')
    await startLocalPress(host, fileOf(c, await host.now()), (_, o) => void outcomes.push(o.outcome))
    const after = await host.read()

    expect([after.lastHerdrPress?.outcome, outcomes, delivered]).toEqual(['refused', ['refused'], []])
    expect([after.ledger, after.lastActions]).toEqual([before.ledger, before.lastActions])
  }
})

test('a press that sends the agent a message is refused when its file says it already ran', async () => {
  const presses = (id: string, label: string): Case['press'][] => [
    { action: 'explain', id },
    { action: 'done', id },
    { action: 'step', id, step: 0, label },
    { action: 'thread-address', ref: FIX_REF, thread: THREAD.id },
  ]
  for (const index of presses('', '').keys()) {
    const { host, delivered, id } = await askedHost()
    await host.update(s => ({
      ...s,
      ledger: {
        ...s.ledger,
        items: s.ledger.items.map(i => ({ ...i, helps: [RUN] })),
      },
      prViews: { ...s.prViews, views: { [FIX_REF]: { ...READY_PR, threads: [THREAD] } } },
    }))
    const before = await host.read()
    const row = before.ledger.items[0]
    const press = presses(id, (row && stepsOf(row, NO_SESSION_PRS)[0]?.label) ?? '')[index]
    if (!press) throw new Error('no press')
    await startHerdrFile(host, fileOf({ press, when: undefined, result: { error: null } }, await host.now()), 's1')
    const after = await host.read()

    expect([press.action, after.lastHerdrPress?.outcome, delivered]).toEqual([press.action, 'refused', []])
    expect([after.ledger, after.lastActions]).toEqual([before.ledger, before.lastActions])
  }
})

test('a press that its file says already ran neither takes back a held message nor sends it early', async () => {
  const presses = (id: string): RowPress[] => [
    { action: 'undo', id },
    { action: 'type', id, text: 'Use Redis' },
    { action: 'explain', id },
  ]
  for (const index of presses('').keys()) {
    const { host, delivered, id, version } = await askedHost()
    const held: Case = { press: { action: 'type', id, text: 'Use Postgres' }, when: [version] }
    await startHerdrFile(host, fileOf(held, await host.now()), 's1')
    const before = await host.read()
    const press = presses(id)[index]
    if (!press) throw new Error('no press')
    const claimed: Case = { press, when: [version], result: { error: null } }
    await startHerdrFile(host, { ...fileOf(claimed, await host.now()), id: 'p2' }, 's1')
    const after = await host.read()

    expect(before.lastActions[id]?.delivery?.state).toBe('held')
    expect([press.action, after.lastHerdrPress?.outcome, delivered]).toEqual([press.action, 'refused', []])
    expect([after.ledger, after.lastActions]).toEqual([before.ledger, before.lastActions])
  }
})

test('a press that does nothing leaves its row’s held message waiting with Cancel', async () => {
  const cases = (id: string): { held: RowPress; press: RowPress; result?: { error: null } }[] => {
    const reply: RowPress = { action: 'type', id, text: 'Use Postgres' }
    const answer: RowPress = { action: 'answer', id, option: 'Postgres' }
    return [
      { held: reply, press: { action: 'step', id, step: 0, label: 'No such step' } },
      { held: reply, press: { action: 'step', id, step: 0, label: 'No such step' }, result: { error: null } },
      { held: reply, press: { action: 'previews', id }, result: { error: null } },
      { held: reply, press: { action: 'type', id, text: '  ' } },
      { held: answer, press: { action: 'explain', id } },
    ]
  }
  for (const index of cases('').keys()) {
    const { host, delivered, id, version } = await askedHost()
    const given = cases(id)[index]
    if (!given) throw new Error('no case')
    await startHerdrFile(host, fileOf({ press: given.held, when: [version] }, await host.now()), 's1')
    const before = await host.read()
    const when: Precondition[] = [{ kind: 'row-version', row: id, version: rowVersion(before, id) }]
    const { press, result } = given
    const idle: Case = { press, when, ...(result ? { result } : {}) }
    await startHerdrFile(host, { ...fileOf(idle, await host.now()), id: 'p2' }, 's1')
    const after = await host.read()

    expect([before.lastActions[id]?.delivery?.state, index, delivered]).toEqual(['held', index, []])
    expect(after.lastActions).toEqual(before.lastActions)
  }
})

test('an open or copy leaves its row’s held message waiting with Cancel, whether or not its look ran it', async () => {
  const link: Help = { kind: 'link', url: 'https://example.com/spec', name: 'spec' }
  const copy: Help = { kind: 'copy', text: 'maxmemory 2gb', name: 'setting' }
  for (const help of [link, copy])
    for (const result of [undefined, { error: null }]) {
      const { host, delivered, id } = await askedHost()
      await host.update(s => ({
        ...s,
        ledger: { ...s.ledger, items: s.ledger.items.map(i => ({ ...i, helps: [help] })) },
      }))
      const drawn = await host.read()
      const item = drawn.ledger.items[0]
      const step = item && stepsOf(item, NO_SESSION_PRS)[0]
      if (!step) throw new Error('no step')
      const when: Precondition[] = [{ kind: 'row-version', row: id, version: rowVersion(drawn, id) }]
      await startHerdrFile(
        host,
        fileOf({ press: { action: 'type', id, text: 'Use Postgres' }, when }, await host.now()),
        's1',
      )
      const press: RowPress = { action: 'step', id, step: 0, label: step.label }
      const opened: Case = { press, when, ...(result ? { result } : {}) }
      await startHerdrFile(host, { ...fileOf(opened, await host.now()), id: 'p2' }, 's1')
      const after = await host.read()
      const last = after.lastActions[id]
      const row = allRows(sessionView(after, await host.now(), SETTLED_MS, NO_HOLDS)).find(r => r.id === id)

      expect([after.lastHerdrPress?.outcome, delivered]).toEqual(['applied', []])
      expect([last?.delivery?.state, last?.result?.action, last?.result?.state]).toEqual(['held', 'step-0', 'done'])
      expect(row?.actions.map(a => a.label)).toEqual(['Cancel'])
    }
})

test('a reply is refused when its question changes while the row’s held message goes out', async () => {
  for (const from of ['remote command', 'local press']) {
    const { host, id, version } = await askedHost()
    const held: Case = { press: { action: 'type', id, text: 'Use Postgres' }, when: [version] }
    await startHerdrFile(host, fileOf(held, await host.now()), 's1')
    const changing = {
      ...host,
      deliver: async (...sent: Parameters<typeof host.deliver>) => {
        const outcome = await host.deliver(...sent)
        await host.update(s => ({
          ...s,
          ledger: { ...s.ledger, items: s.ledger.items.map(i => ({ ...i, ask: 'Which database?' })) },
        }))
        return outcome
      },
    }
    const press: RowPress = { action: 'type', id, text: 'Use Redis' }
    const expected = rowVersion(await host.read(), id)
    const issuedAt = await host.now()
    if (from === 'remote command') {
      const commandId = `${issuedAt.toString(36)}-abcdefghijklmnopq`
      const command = {
        format: 2 as const,
        kind: 'command' as const,
        id: commandId,
        session: 's1',
        issuedAt,
        expected,
        press,
      }
      await startRemoteCommand(changing, command, 's1')
    } else await startLocalPress(changing, fileOf({ press, when: [version] }, issuedAt), () => undefined)
    const { ledger, lastActions } = await host.read()

    expect([from, ledger.items[0]?.ask, lastActions[id]?.reply]).toEqual([from, 'Which database?', 'Use Postgres'])
  }
})

test('a merge whose PR could not be read is refused in both press folders, and says that nothing was sent', async () => {
  const { host, delivered } = await askedHost()
  const unread = { ...host, refreshPrs: async () => undefined }
  const merge: Case = { press: { action: 'pr-merge', ref: FIX_REF }, when: [HEAD] }
  const outcomes: LocalPressOutcome[] = []
  await startHerdrFile(unread, fileOf(merge, await host.now()), 's1')
  await startLocalPress(unread, fileOf(merge, await host.now()), (_, o) => void outcomes.push(o))
  const why = expect.stringMatching(/^Nothing was sent\. Could not refresh/)

  expect((await host.read()).lastHerdrPress).toEqual({ id: 'p1', outcome: 'refused', why })
  expect(outcomes).toEqual([expect.objectContaining({ outcome: 'refused', reason: why })])
  expect(delivered).toEqual([])
})

test('a merge that names a commit is refused while the session knows none for the PR', async () => {
  const merge: Case = { press: { action: 'pr-merge', ref: FIX_REF }, when: [HEAD] }
  const { host, delivered } = await askedHost()
  await host.update(s => {
    const { headSha: _head, ...pr } = READY_PR
    return { ...s, prViews: { ...s.prViews, views: { [FIX_REF]: pr } } }
  })
  const outcomes: LocalPressOutcome['outcome'][] = []
  await startHerdrFile(host, fileOf(merge, await host.now()), 's1')
  await startLocalPress(host, fileOf(merge, await host.now()), (_, o) => void outcomes.push(o.outcome))

  expect([(await host.read()).lastHerdrPress?.outcome, outcomes, delivered]).toEqual(['refused', ['stale'], []])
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
