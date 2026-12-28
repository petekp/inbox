import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { conversationRead, isAgentMessage } from '../core/domain/conversation'
import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { reopenFinding, reopenItem } from '../core/domain/ledger-close'
import { expireOpen, findingsPastCap, recordedPastCap, withPersonTurn } from '../core/domain/ledger-expiry'
import { addFinding, applyExchangeUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { parseStatus } from '../core/domain/status'
import { removeGoal, setTypedGoal } from '../core/domain/status-goal-ops'
import { applyStatus } from '../core/domain/status-ops'
import type { SessionStatus } from '../types'

function must<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(`expected ${label}`)
  return value
}

function makeRng(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 0x1_0000_0000
  }
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
  const pick = <T>(items: readonly T[]): T => must(items[int(0, items.length - 1)], 'picked item')
  return { next, int, pick }
}

function assertStatusInvariants(s: SessionStatus | null) {
  if (!s) return
  const milestoneIds = new Set(s.milestones.map(m => m.id))
  const subjectIds = new Set(s.subjects.map(sub => sub.id))
  expect(subjectIds.size).toBe(s.subjects.length)
  expect(milestoneIds.size).toBe(s.milestones.length)
  for (const [subId, target] of Object.entries(s.serves)) {
    expect(subjectIds.has(subId)).toBe(true)
    if (target !== 'none') expect(milestoneIds.has(target)).toBe(true)
  }
  for (const sub of s.subjects) {
    if (sub.status === 'done' || sub.status === 'dropped') {
      expect(sub.closedAt).not.toBeNull()
    } else {
      expect(sub.closedAt).toBeNull()
    }
  }
  for (const sub of s.subjects) {
    if (sub.into !== null) {
      expect(sub.into).not.toBe(sub.id)
      expect(subjectIds.has(sub.into)).toBe(true)
    }
  }
}

describe('domain invariants: Status', () => {
  test('seeded Status op sequences preserve milestone links, merged subjects, closed states, and unique IDs', () => {
    const rng = makeRng(0x5a7051)
    let status: SessionStatus | null = null
    let now = 1_000_000
    const askIds = new Set(['i1', 'i2'])
    const names = ['Auth flow', 'Cache layer', 'Search index', 'Release prep', 'Test suite']
    const milestoneNames = ['Core auth', 'Fast reads', 'Green CI', 'Ship release']
    const states = ['working', 'queued', 'waits-on-other'] as const

    let sawMilestones = false
    let sawServes = false
    let sawInto = false

    for (let step = 0; step < 250; step++) {
      now += 10_000
      const lines: string[] = []
      const count = rng.int(1, 4)
      for (let i = 0; i < count; i++) {
        const roll = rng.next()
        const subs = status?.subjects ?? []
        const openSubs = subs.filter(s => s.status !== 'done' && s.status !== 'dropped')
        const ms = status?.milestones ?? []
        if (roll < 0.25) {
          const st = rng.pick(states)
          lines.push(`NEW: ${st} | ${rng.pick(names)} | step ${step}`)
        } else if (roll < 0.45 && subs.length > 0) {
          const target = rng.pick(subs)
          lines.push(`SET: ${target.id} | ${rng.pick(states)} | working ${step}`)
        } else if (roll < 0.6 && openSubs.length > 0) {
          const target = rng.pick(openSubs)
          lines.push(`DONE: ${target.id} | finished ${step}`)
        } else if (roll < 0.72 && openSubs.length > 0) {
          const target = rng.pick(openSubs)
          const into =
            openSubs.length > 1 && rng.next() < 0.5 ? rng.pick(openSubs.filter(o => o.id !== target.id)) : null
          lines.push(into ? `DROP: ${target.id} | merged | INTO ${into.id}` : `DROP: ${target.id} | obsolete`)
        } else if (roll < 0.82) {
          const primary = rng.pick(milestoneNames)
          const secondary = rng.pick(milestoneNames.filter(name => name !== primary))
          lines.push(`GOAL: Ship ${primary} | working ${primary}; queued ${secondary}`)
        } else if (roll < 0.9 && subs.length > 0 && ms.length > 0) {
          const sub = rng.pick(subs)
          const m = rng.pick(ms)
          lines.push(`SERVES: ${sub.id} | ${rng.next() < 0.2 ? 'none' : m.id}`)
        } else if (roll < 0.95 && ms.length > 0) {
          const m = rng.pick(ms)
          lines.push(`MILESTONE: ${rng.pick(['done', 'working', 'dropped'])} | ${m.id}`)
        } else {
          lines.push('RETIRE: done')
        }
      }
      const raw = lines.join('\n')
      const parsed = must(parseStatus(raw), `parseStatus for:\n${raw}`)
      status = applyStatus(status, parsed, now, askIds)
      assertStatusInvariants(status)
      if (status) {
        if (status.milestones.length > 0) sawMilestones = true
        if (Object.values(status.serves).some(target => target !== 'none')) sawServes = true
        if (status.subjects.some(sub => sub.into !== null)) sawInto = true
      }
    }

    expect(status).not.toBeNull()
    expect(sawMilestones).toBe(true)
    expect(sawServes).toBe(true)
    expect(sawInto).toBe(true)
  })

  test('refused GOAL leaves the prior goal and milestones intact, and user-typed/removed goals win', () => {
    const startParsed = must(
      parseStatus('NEW: working | Auth flow | implementing\nGOAL: Ship auth | working Login; queued Logout'),
      'start status ops',
    )
    const start = must(applyStatus(null, startParsed, 1000, new Set()), 'start status')
    expect(start.goal?.text).toBe('Ship auth')
    const priorMilestones = start.milestones.map(m => m.id)

    const typed = setTypedGoal(start, 'Harden login flow', 2000)
    const typedGoal = must(typed.goal, 'typed goal')
    expect(typedGoal.text).toBe('Harden login flow')
    expect(typedGoal.source).toBe('typed')
    const overwriteParsed = must(
      parseStatus('GOAL: Unrelated refactor | working Rewrite router; queued Rewrite CSS'),
      'overwrite goal ops',
    )
    const afterModelGoal = must(applyStatus(typed, overwriteParsed, 3000, new Set(), typedGoal.setAt), 'after model')
    expect(afterModelGoal.goal?.text).toBe('Harden login flow')
    assertStatusInvariants(afterModelGoal)

    const removed = removeGoal(typed, 4000)
    expect(removed.goal).toBeNull()
    const resurrectParsed = must(
      parseStatus('GOAL: Harden login flow | working Login; queued Logout'),
      'resurrect goal ops',
    )
    const afterResurrect = must(
      applyStatus(removed, resurrectParsed, 5000, new Set(), null, removed.goalRemoved?.removedAt ?? null),
      'after resurrect',
    )
    expect(afterResurrect.goal).toBeNull()

    const refusedParsed = must(parseStatus('GOAL: New tiny goal | working Only one'), 'refused goal ops')
    const refused = must(applyStatus(start, refusedParsed, 6000, new Set()), 'refused status')
    expect(refused.goal?.text).toBe('Ship auth')
    expect(refused.milestones.map(m => m.id)).toEqual(priorMilestones)
    assertStatusInvariants(refused)
  })
})

describe('domain invariants: Ledger', () => {
  test('open items, findings, and closed records stay disjoint across additions, closes, fixes, and reopenings', () => {
    const rng = makeRng(0x1ed9e4)
    let ledger = EMPTY
    let now = 10_000
    let sawClosedItems = false
    let sawClosedFindings = false
    let sawReopenedItemSurvived = false
    let sawReopenedFinding = false

    for (let turn = 1; turn <= 50; turn++) {
      now += 1_000
      ledger = withPersonTurn({ ...ledger, turn }, turn)
      if (rng.next() < 0.35) {
        ledger = addFinding(ledger, {
          kind: 'issue',
          title: `Issue ${turn}`,
          detail: `detail ${turn}`,
          path: null,
          at: now,
        }).ledger
      }

      const roll = rng.next()
      let replyText = 'NONE'
      let personText = `Message ${turn}`
      let agentReply = `Reply ${turn}`
      const openItem = ledger.items[0]
      const openFinding = ledger.findings[0]
      const closedItem = ledger.closed.at(-1)
      const closedFinding = ledger.closedFindings.at(-1)
      let reopenedItemId: string | null = null

      if (roll < 0.35) {
        const ask = `Use strategy ${turn} for auth?`
        replyText = `NEW: question | - | ${ask} | Alpha / Beta | Alpha`
        agentReply = `${ask} Alpha or Beta? I recommend Alpha.`
      } else if (roll < 0.58 && openItem) {
        replyText = `CLOSED: ${openItem.id} | Answered with Alpha`
        personText = `Go with Alpha for ${openItem.ask}`
      } else if (roll < 0.78 && openFinding) {
        replyText = `FIXED: ${openFinding.id} | Fixed in source`
        agentReply = `Fixed ${openFinding.title} in the module.`
      } else if (roll < 0.88 && closedItem) {
        ledger = reopenItem(ledger, closedItem.id)
        expect(ledger.items.some(i => i.id === closedItem.id)).toBe(true)
        expect(ledger.closed.some(c => c.id === closedItem.id)).toBe(false)
        reopenedItemId = closedItem.id
      } else if (roll < 0.96 && closedFinding) {
        ledger = reopenFinding(ledger, closedFinding.id)
        expect(ledger.findings.some(f => f.id === closedFinding.id)).toBe(true)
        expect(ledger.closedFindings.some(f => f.id === closedFinding.id)).toBe(false)
        sawReopenedFinding = true
      }

      const exchange = {
        turn,
        person: personText,
        trigger: 'person' as const,
        reply: agentReply,
        press: null,
        screen: 'needsYou' as const,
        activity: [],
        tasks: [],
      }
      const parsed = must(parseReply(replyText, exchange), `parseReply for ${replyText}`)
      const prevClosedItems = ledger.closed.length
      const prevClosedFindings = ledger.closedFindings.length
      ledger = applyExchangeUpdate(ledger, parsed, exchange, now + 500, now + 100)
      if (ledger.closed.length > prevClosedItems) sawClosedItems = true
      if (ledger.closedFindings.length > prevClosedFindings) sawClosedFindings = true
      if (reopenedItemId && ledger.items.some(i => i.id === reopenedItemId)) sawReopenedItemSurvived = true

      const openIds = new Set(ledger.items.map(i => i.id))
      const closedIds = new Set(ledger.closed.map(c => c.id))
      const findingIds = new Set(ledger.findings.map(f => f.id))
      const closedFindingIds = new Set(ledger.closedFindings.map(f => f.id))
      expect(openIds.size).toBe(ledger.items.length)
      expect(findingIds.size).toBe(ledger.findings.length)
      for (const id of openIds) expect(closedIds.has(id)).toBe(false)
      for (const id of findingIds) expect(closedFindingIds.has(id)).toBe(false)

      const once = upgradeLedger(ledger)
      const twice = upgradeLedger(once)
      expect(twice).toEqual(once)
    }

    const recentAsk = 'Keep recent reopened question?'
    const addExchange = {
      turn: 51,
      person: 'Status check',
      trigger: 'person' as const,
      reply: `${recentAsk} Yes or No? I recommend Yes.`,
      press: null,
      screen: 'needsYou' as const,
      activity: [],
      tasks: [],
    }
    ledger = withPersonTurn({ ...ledger, turn: 51 }, 51)
    ledger = applyExchangeUpdate(
      ledger,
      must(parseReply(`NEW: question | - | ${recentAsk} | Yes / No | Yes`, addExchange), 'add recent'),
      addExchange,
      now + 2_000,
      now + 1_500,
    )
    const added = must(
      ledger.items.find(i => i.ask === recentAsk),
      'recent added item',
    )
    const closeExchange = {
      turn: 52,
      person: `Yes for ${recentAsk}`,
      trigger: 'person' as const,
      reply: 'Noted.',
      press: null,
      screen: 'needsYou' as const,
      activity: [],
      tasks: [],
    }
    ledger = withPersonTurn({ ...ledger, turn: 52 }, 52)
    ledger = applyExchangeUpdate(
      ledger,
      must(parseReply(`CLOSED: ${added.id} | Yes`, closeExchange), 'close recent'),
      closeExchange,
      now + 3_000,
      now + 2_500,
    )
    expect(ledger.closed.some(c => c.id === added.id)).toBe(true)
    ledger = reopenItem(ledger, added.id)
    expect(ledger.items.some(i => i.id === added.id)).toBe(true)
    expect(ledger.closed.some(c => c.id === added.id)).toBe(false)
    const settleExchange = {
      turn: 53,
      person: 'Continue',
      trigger: 'person' as const,
      reply: 'Continuing.',
      press: null,
      screen: 'needsYou' as const,
      activity: [],
      tasks: [],
    }
    ledger = withPersonTurn({ ...ledger, turn: 53 }, 53)
    ledger = applyExchangeUpdate(
      ledger,
      must(parseReply('NONE', settleExchange), 'settle after reopen'),
      settleExchange,
      now + 4_000,
      now + 3_500,
    )
    expect(ledger.items.some(i => i.id === added.id)).toBe(true)
    sawReopenedItemSurvived = true

    expect(sawClosedItems).toBe(true)
    expect(sawClosedFindings).toBe(true)
    expect(sawReopenedItemSurvived).toBe(true)
    expect(sawReopenedFinding).toBe(true)
  })

  test('recorded asks and findings never expire under the inbox-model cap', () => {
    let items = EMPTY.items
    let findings = EMPTY.findings
    for (let i = 1; i <= 25; i++) {
      items = [
        ...items,
        {
          id: `r${i}`,
          kind: 'question',
          label: null,
          ask: `Recorded ask ${i}?`,
          options: ['A', 'B'],
          rec: 'A',
          helps: [],
          turn: 1,
          at: i,
          reportedAt: i,
          from: 'record',
        },
      ]
    }
    for (let i = 1; i <= 35; i++) {
      findings = [
        ...findings,
        { id: `f${i}`, kind: 'issue', title: `Finding ${i}`, detail: `detail ${i}`, path: null, at: i },
      ]
    }
    const personTurns = Array.from({ length: 20 }, (_, i) => i + 1)
    const { kept, expired } = expireOpen(items, { turn: 20, personTurns }, 999_999)
    expect(kept.length).toBe(25)
    expect(expired.length).toBe(0)
    expect(recordedPastCap(kept)).toBe(25)
    expect(findingsPastCap(findings)).toBe(35)
  })
})

describe('domain invariants: adversarial linear-time parsing', () => {
  test('5,000 unclosed <hc> tags and malformed Status lines finish well under 200 ms', () => {
    const hcFlood = '<hc>'.repeat(5000) + ' trailing text'
    const conversation = 'Person: ' + hcFlood
    const badStatus = ['NEW: | |', 'DONE: s999 | ' + 'x'.repeat(2000), '<hc>'.repeat(1000)].join('\n')
    const durations = Array.from({ length: 3 }, () => {
      const started = performance.now()
      const isAgent = isAgentMessage(hcFlood)
      const exchanges = conversationRead(conversation)
      parseStatus(badStatus)
      const elapsed = performance.now() - started
      expect(typeof isAgent).toBe('boolean')
      expect(exchanges[0]?.person).toBe(hcFlood)
      return elapsed
    })
    expect(durations.sort((a, b) => a - b)[1]).toBeLessThan(200)
  })
})
