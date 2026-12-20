import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { askStatus, parseStatus } from '../core/domain/status'
import { goalPressed } from '../core/domain/goal-press'
import { removeGoal } from '../core/domain/status-goal-ops'
import { upgradeStatus } from '../core/domain/status-upgrade'
import { emptyTab } from '../core/view/empty-tab'
import { goalKeyPlan } from '../core/view/status-keys'
import { applyStatus } from '../core/domain/status-ops'
import { goalBlocks } from '../core/domain/status-prompt-goal'
import { statusRetry } from '../core/domain/status-retry'
import type { Ledger, SessionStatus } from '../types'
import { after, MIN, opsOf, page } from './status-helpers'

const WORK = 'NEW: working | Import | CSV works\nNEW: queued | Dark mode | not started'
const MET = 'GOAL: Import ready to demo | done Import works; done Error messages'
const PROMPT = '<subjects>\n…\n</subjects>'

const met = (): SessionStatus => after(after(null, WORK, 10 * MIN), MET, 20 * MIN)
const record = () => ({ kind: 'mark' as const, action: 'remove-goal', text: 'Removed', at: 0 })
const ledgerOf = (overview: SessionStatus) => ({ overview, items: [] }) as unknown as Ledger
const isAsked = (o: SessionStatus | null) => goalBlocks(o, 30 * MIN).some(b => b.startsWith('<next-goal>'))

async function asked(last: SessionStatus | null, answers: string[]) {
  const prompts: string[] = []
  const { answer: applied } = await askStatus(
    async retry => {
      prompts.push(retry ?? PROMPT)
      return { text: answers.shift() ?? null }
    },
    statusRetry({ last, asks: [], tasks: [], now: 30 * MIN }, PROMPT, 'reply'),
  )

  return { prompts, applied }
}

test('a GOAL line refused since no open subject is on the list is asked once more for the work only while no goal runs and the answer wrote no NEW line, and the NEW and GOAL lines of the second answer set the goal', async () => {
  const goal = 'GOAL: Import ready to demo | working Import works; queued Error messages'
  const once = await asked(null, ['NEW: working | Import | CSV works\n' + goal, 'NO CHANGE'])
  expect(once.prompts).toHaveLength(1)
  const finished = await asked(null, [
    `NEW: working | Import | CSV works\nDONE: Import | CSV works\n${goal}`,
    'NO CHANGE',
  ])
  expect(finished.prompts).toHaveLength(1)
  const running = after(null, `${WORK}\n${goal}`, 20 * MIN)
  const other = await asked(running, ['GOAL: Export ready | working Export works', 'NO CHANGE'])
  expect(other.prompts).toHaveLength(1)

  const refused = await asked(null, [goal, `NEW: working | Import | CSV works\n${goal}`])
  expect(refused.prompts).toHaveLength(2)
  expect(refused.prompts[1]).toContain(`<your-answer>\n${goal}\n</your-answer>`)
  if (refused.applied === null) throw new Error('the refused answer and its retry applied nothing')
  const o = applyStatus(null, refused.applied, 30 * MIN, new Set())
  expect(o?.goal?.text).toBe('Import ready to demo')
  expect(o?.subjects.map(s => s.name)).toEqual(['Import'])
})

test('a GOAL line refused for too few milestones while no goal runs is asked once more, and the GOAL and SERVES lines of the second answer set the goal', async () => {
  const short = 'NEW: working | Import | CSV works\nGOAL: Import ready to demo | working Import works'
  const full = 'GOAL: Import ready to demo | working Import works; queued Error messages\nSERVES: Import | Import works'
  const running = after(
    null,
    `${WORK}\nGOAL: Import ready to demo | working Import works; queued Error messages`,
    20 * MIN,
  )
  const withGoal = await asked(running, ['GOAL: Export ready | working Export works', 'NO CHANGE'])
  expect(withGoal.prompts).toHaveLength(1)

  const refused = await asked(null, [short, full])
  expect(refused.prompts).toHaveLength(2)
  expect(refused.prompts[1]).toContain('code read 1 in it')
  if (refused.applied === null) throw new Error('the refused answer and its retry applied nothing')
  const o = applyStatus(null, refused.applied, 30 * MIN, new Set())
  expect(o?.goal?.text).toBe('Import ready to demo')
  expect(o?.milestones.map(m => m.name)).toEqual(['Import works', 'Error messages'])
  expect(o?.subjects.map(s => s.name)).toEqual(['Import'])

  const declined = await asked(null, [short, 'GOAL: -'])
  if (declined.applied === null) throw new Error('the refused answer and its retry applied nothing')
  expect(applyStatus(null, declined.applied, 30 * MIN, new Set())?.goal ?? null).toBeNull()
})

test('a milestone an answer names after a subject is asked for once more, and the second answer names it only when its lines still set the goal', async () => {
  const subjects =
    'NEW: working | Search speed | 0.3 s on large libraries\nNEW: working | Recency ranking | sort started'
  const goal = (name: string) =>
    `GOAL: Fast search with recent notes first | working Search fast: 0.3 s now; working ${name}: sort started\nSERVES: Search speed | Search fast\nSERVES: Recency ranking | ${name}`
  const outcome = await asked(null, [`${subjects}\n${goal('Search results')}`, 'NO CHANGE'])
  expect(outcome.prompts).toHaveLength(1)

  const renamed = await asked(null, [`${subjects}\n${goal('Recency ranking')}`, goal('Recent notes first')])
  expect(renamed.prompts).toHaveLength(2)
  expect(renamed.prompts[1]).toContain('"Recency ranking" with the bare name of a subject')
  if (renamed.applied === null) throw new Error('the answer and its retry applied nothing')
  const o = applyStatus(null, renamed.applied, 30 * MIN, new Set())
  expect(o?.milestones.map(m => m.name)).toEqual(['Search fast', 'Recent notes first'])
  const ranking = o?.subjects.find(s => s.name === 'Recency ranking')
  expect(ranking && o?.milestones.find(m => m.id === o.serves[ranking.id])?.name).toBe('Recent notes first')

  for (const second of ['NO CHANGE', 'GOAL: -', goal('Recency ranking')]) {
    const kept = await asked(null, [`${subjects}\n${goal('Recency ranking')}`, second])
    if (kept.applied === null) throw new Error('the answer and its retry applied nothing')
    const k = applyStatus(null, kept.applied, 30 * MIN, new Set())
    expect(k?.goal?.text).toBe('Fast search with recent notes first')
    expect(k?.milestones.map(m => m.name)).toEqual(['Search fast', 'Recency ranking'])
  }

  const running = after(null, `${subjects}\n${goal('Search results')}`, 20 * MIN)
  const typo = 'NEW: queued | Typo tolerance | not started'
  const added = await asked(running, [
    `${typo}\nMILESTONE: queued | Typo tolerance | not started\nSERVES: Typo tolerance | Typo tolerance`,
    'MILESTONE: queued | Typos forgiven | not started\nSERVES: Typo tolerance | Typos forgiven',
  ])
  expect(added.prompts).toHaveLength(2)
  if (added.applied === null) throw new Error('the answer and its retry applied nothing')
  const a = applyStatus(running, added.applied, 30 * MIN, new Set())
  expect(a?.milestones.map(m => m.name)).toEqual(['Search fast', 'Search results', 'Typos forgiven'])
})

test('reads GOAL: - or GOAL: none as no goal', () => {
  expect(opsOf('GOAL: -\nGOAL: none')).toEqual([{ kind: 'no-goal' }, { kind: 'no-goal' }])
})

test('the call is asked for the goal while no goal runs', () => {
  expect(met().goal?.metAt).not.toBeNull()
  expect(isAsked(met())).toBe(true)
  expect(isAsked(null)).toBe(true)
  expect(
    isAsked(after(null, `${WORK}\nGOAL: Import ready to demo | working Import works; queued Error messages`, 20 * MIN)),
  ).toBe(false)
})

test('an answer with no GOAL line while the goal is asked is asked once more, with that answer, and only the goal and SERVES lines of the second are added to the first', async () => {
  const { prompts, applied } = await asked(met(), [
    'NEW: working | Store listing | screenshots taken\nDONE: Dark mode | shipped',
    'NEW: working | Store page | redone\nGOAL: Import in the store | working Listing ready; queued Store review\nSERVES: Store listing | Listing ready',
  ])

  expect(prompts).toHaveLength(2)
  expect(prompts[1]).toContain(`${PROMPT}\n<your-answer>\nNEW: working | Store listing | screenshots taken`)
  expect(applied).toEqual({
    kind: 'ops',
    ops: [
      { kind: 'new', status: 'working', name: 'Store listing', text: 'screenshots taken' },
      { kind: 'done', ref: 'Dark mode', text: 'shipped' },
      expect.objectContaining({ kind: 'goal', text: 'Import in the store' }),
      { kind: 'serves', subject: 'Store listing', milestone: 'Listing ready' },
    ],
  })
  if (applied === null) throw new Error('the answer and its retry applied nothing')
  const o = applyStatus(met(), applied, 30 * MIN, new Set())
  const listing = o?.subjects.find(s => s.name === 'Store listing')
  const ready = o?.milestones.find(m => m.name === 'Listing ready')
  if (!listing || !ready) throw new Error('the retry did not add the subject or the milestone')
  expect(o?.serves[listing.id]).toBe(ready.id)
  expect((await asked(met(), ['NO CHANGE', 'GOAL: -\nSERVES: Import | -'])).applied).toEqual({
    kind: 'ops',
    ops: [{ kind: 'no-goal' }],
  })
  const refused = await asked(met(), [
    'NO CHANGE',
    'GOAL: Import follow-ups | working Import works\nSERVES: Dark mode | Import works',
  ])
  expect(refused.applied?.kind === 'ops' ? refused.applied.ops.map(op => op.kind) : null).toEqual(['goal'])
})

test('an answer that gives the next goal, or GOAL: -, is asked once, and a second answer with no goal line leaves the first', async () => {
  expect((await asked(met(), ['GOAL: -'])).prompts).toHaveLength(1)
  expect(
    (await asked(met(), ['GOAL: Import in the store | working Store listing; queued Store review'])).prompts,
  ).toHaveLength(1)

  const unread = await asked(met(), ['SET: Import | working | CSV and JSON work', 'Sure, here you go.'])
  expect(unread.prompts).toHaveLength(2)
  expect(unread.applied).toEqual({
    kind: 'ops',
    ops: [{ kind: 'set', ref: 'Import', status: 'working', text: 'CSV and JSON work' }],
  })
})

test('an answer that meets the goal with no GOAL line is asked whether the exchange names the next work, and GOAL: - keeps the met goal', async () => {
  const running = after(
    null,
    `${WORK}\nGOAL: Import ready to demo | working Import works; queued Error messages`,
    20 * MIN,
  )
  const meets = 'DONE: Import works | shipped\nDONE: Error messages | clear'
  const next = 'GOAL: Import in the store | working Store listing; queued Store review'
  const named = await asked(running, [meets, next])

  expect(named.prompts).toHaveLength(2)
  expect(named.prompts[1]).toContain('Your answer met the goal, and it has no GOAL line.')
  expect(named.applied?.kind === 'ops' && named.applied.ops.at(-1)).toMatchObject({
    kind: 'goal',
    text: 'Import in the store',
  })

  const unasked = await asked(running, [`${meets}\nGOAL: -`, next])
  const unaskedOps = unasked.applied?.kind === 'ops' ? unasked.applied.ops : []

  expect(unasked.prompts).toHaveLength(2)
  expect(unaskedOps.at(-1)).toMatchObject({ kind: 'goal', text: 'Import in the store' })
  expect(unaskedOps.some(op => op.kind === 'no-goal')).toBe(false)

  const none = await asked(running, [meets, 'GOAL: -'])
  const kept = none.applied && applyStatus(running, none.applied, 25 * MIN, new Set())

  expect(none.prompts).toHaveLength(2)
  expect(kept?.goal).toMatchObject({ text: 'Import ready to demo' })
  expect(kept?.goal?.metAt).not.toBeNull()
})

test('an answer of only GOAL: - changes nothing but the note of the work it judged', () => {
  const none = parseStatus('NO CHANGE\nGOAL: -')!

  expect(applyStatus(null, none, 30 * MIN, new Set())).toBeNull()
  expect(applyStatus(met(), none, 30 * MIN, new Set())).toEqual({ ...met(), noGoalFor: expect.any(String) })
})

test('after GOAL: -, an answer with no goal line is asked once more only when the goal, the open subjects or the asks changed', async () => {
  const declined = applyStatus(met(), { kind: 'ops', ops: [{ kind: 'no-goal' }] }, 22 * MIN, new Set())
  const moved = declined && after(declined, 'NEW: working | Search | started', 25 * MIN)

  expect((await asked(declined, ['NO CHANGE'])).prompts).toHaveLength(1)
  expect((await asked(moved, ['NO CHANGE', 'GOAL: -'])).prompts).toHaveLength(2)
})

test('while the Status holds nothing, an answer that adds no subject is not asked for the next goal, and one that adds a subject is', async () => {
  expect((await asked(null, ['NO CHANGE', 'GOAL: -'])).prompts).toHaveLength(1)
  expect((await asked(null, ['NEW: working | Search | started', 'GOAL: -'])).prompts).toHaveLength(2)
})

test('Remove goal notes the work as it stands, so the call is not asked for a goal again until that work changes', async () => {
  const running = after(
    null,
    `${WORK}\nGOAL: Import ready to demo | working Import works; queued Error messages`,
    20 * MIN,
  )
  const pressed = goalPressed(ledgerOf(running), { action: 'remove-goal', id: 'goal' }, record, 22 * MIN)
  const removed = 'ledger' in pressed ? pressed.ledger.overview : null
  if (!removed) throw new Error('Remove goal changed nothing')
  expect(removed.goal).toBeNull()
  expect(removed.noGoalFor).not.toBeNull()

  expect((await asked(removed, ['NO CHANGE'])).prompts).toHaveLength(1)
  const moved = after(removed, 'NEW: working | Search | started', 25 * MIN)
  expect((await asked(moved, ['NO CHANGE', 'GOAL: -'])).prompts).toHaveLength(2)
})

test('a saved Status with a suggested goal upgrades without it, and the call is asked for the goal', () => {
  const saved = { ...met(), suggestedGoal: 'Import shipped to the store' }
  const upgraded = upgradeStatus(saved)
  expect(upgraded && 'suggestedGoal' in upgraded).toBe(false)
  expect(isAsked(upgraded)).toBe(true)
})

test('Set a goal opens an empty goal field, as the primary button of the empty Status page, quiet on the Goal heading of a page with work, and normal once the goal is met', () => {
  const empty = { statusPage: page(null, 20 * MIN) } as Parameters<typeof emptyTab>[0]
  const setAGoal = { label: 'Set a goal', press: { action: 'type-goal', text: '' } }
  expect(emptyTab(empty, { tab: 'overview', isGoalFieldOpen: false })?.under).toMatchObject({
    is: 'set-goal',
    keys: [{ ...setAGoal, emphasis: 'primary' }],
  })
  expect(goalKeyPlan(page(after(null, WORK, 10 * MIN), 20 * MIN))).toMatchObject([{ ...setAGoal, emphasis: 'quiet' }])
  expect(goalKeyPlan(page(met(), 30 * MIN))).toMatchObject([{ ...setAGoal, emphasis: 'normal' }, { label: 'Remove' }])
})

test('Undo of a removed goal comes before Set a goal', () => {
  const removed = removeGoal(
    after(null, `${WORK}\nGOAL: Import ready to demo | working Import works; queued Error messages`, 20 * MIN),
    21 * MIN,
  )
  expect(goalKeyPlan(page(removed, 22 * MIN)).map(k => k.label)).toEqual(['Undo', 'Set a goal'])
})
