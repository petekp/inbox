import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { askStatus } from '../core/domain/status'
import { applyStatus } from '../core/domain/status-ops'
import { statusRetry } from '../core/domain/status-retry'
import type { SessionStatus } from '../types'
import { after, MIN } from './status-helpers'

const PROMPT = '<subjects>\n…\n</subjects>'
const SUBJECTS = 'NEW: working | Search speed | 0.3 s on large libraries\nNEW: working | Recency ranking | sort started'
const TYPO = 'NEW: queued | Typo tolerance | not started'
const goal = (name: string) =>
  `GOAL: Fast search with recent notes first | working Search fast: 0.3 s now; working ${name}: sort started\nSERVES: Search speed | Search fast\nSERVES: Recency ranking | ${name}`
const revision = (name: string) =>
  `GOAL: Search ready to ship | working Search fast: 0.3 s now; working Search results: sort started; queued ${name}: not started\nSERVES: Typo tolerance | ${name}`
const milestone = (name: string) => `MILESTONE: queued | ${name} | not started\nSERVES: Typo tolerance | ${name}`
const running = () => after(null, `${SUBJECTS}\n${goal('Search results')}`, 20 * MIN)
const alone = (name: string) => `MILESTONE: queued | ${name} | not started`
const moved = (name: string) => `MILESTONE: working | ${name} | sort started\nSERVES: Recency ranking | ${name}`

async function asked(last: SessionStatus | null, answers: (string | null)[]) {
  const prompts: string[] = []
  const { answer } = await askStatus(
    async retry => {
      prompts.push(retry ?? PROMPT)
      return { text: answers.shift() ?? null }
    },
    statusRetry({ last, asks: [], tasks: [], now: 30 * MIN }, PROMPT, 'reply'),
  )
  if (answer === null) throw new Error('the answer and its retry applied nothing')

  return { prompts, o: applyStatus(last, answer, 30 * MIN, new Set()) }
}

const namesOf = (o: SessionStatus | null) => o?.milestones.map(m => m.name)
const servedBy = (o: SessionStatus | null, subject: string) => {
  const s = o?.subjects.find(x => x.name === subject)
  return s && o?.milestones.find(m => m.id === o.serves[s.id])?.name
}

test('a milestone named for its outcome, or named after a subject as the goal before it already had it, is not asked for again', async () => {
  const outcome = await asked(null, [`${SUBJECTS}\n${goal('Search results')}`, 'NO CHANGE'])
  expect(outcome.prompts).toHaveLength(1)

  const named = after(null, `${SUBJECTS}\n${goal('Recency ranking')}`, 20 * MIN)
  const kept = await asked(named, [
    `${TYPO}\nGOAL: Search ready to ship | working Search fast: 0.3 s now; working Recency ranking: sort started; queued Typos forgiven: not started\nSERVES: Typo tolerance | Typos forgiven`,
    'NO CHANGE',
  ])
  expect(kept.prompts).toHaveLength(1)
  expect(kept.o?.goal?.text).toBe('Search ready to ship')
  expect(namesOf(kept.o)).toEqual(['Search fast', 'Recency ranking', 'Typos forgiven'])
})

test('a milestone a GOAL or MILESTONE line names after a subject is asked for once more, and the lines that name it for its outcome replace the first lines for it', async () => {
  const set = await asked(null, [`${SUBJECTS}\n${goal('Recency ranking')}`, goal('Recent notes first')])
  expect(set.prompts).toHaveLength(2)
  expect(namesOf(set.o)).toEqual(['Search fast', 'Recent notes first'])
  expect(servedBy(set.o, 'Recency ranking')).toBe('Recent notes first')

  const revised = await asked(running(), [`${TYPO}\n${revision('Typo tolerance')}`, revision('Typos forgiven')])
  expect(revised.prompts).toHaveLength(2)
  expect(revised.o?.goal?.text).toBe('Search ready to ship')
  expect(namesOf(revised.o)).toEqual(['Search fast', 'Search results', 'Typos forgiven'])
  expect(servedBy(revised.o, 'Typo tolerance')).toBe('Typos forgiven')

  const added = await asked(running(), [`${TYPO}\n${milestone('Typo tolerance')}`, milestone('Typos forgiven')])
  expect(added.prompts).toHaveLength(2)
  expect(namesOf(added.o)).toEqual(['Search fast', 'Search results', 'Typos forgiven'])
  expect(servedBy(added.o, 'Typo tolerance')).toBe('Typos forgiven')

  const lone = await asked(running(), [`${TYPO}\n${alone('Typo tolerance')}`, alone('Typos forgiven')])
  expect(namesOf(lone.o)).toEqual(['Search fast', 'Search results', 'Typos forgiven'])

  const taken = await asked(running(), [moved('Recency ranking'), moved('Recent notes first')])
  expect(namesOf(taken.o)).toEqual(['Search fast', 'Search results', 'Recent notes first'])
  expect(servedBy(taken.o, 'Recency ranking')).toBe('Recent notes first')
})

test('a second answer that names no milestone for its outcome leaves the first answer, with or without a goal before it', async () => {
  const refused = 'GOAL: Export ready | working Export works'
  const nothing = ['NO CHANGE', '', 'GOAL: -', refused, null]

  for (const second of [...nothing, goal('Recency ranking')]) {
    const set = await asked(null, [`${SUBJECTS}\n${goal('Recency ranking')}`, second])
    expect(set.o?.goal?.text).toBe('Fast search with recent notes first')
    expect(namesOf(set.o)).toEqual(['Search fast', 'Recency ranking'])
  }

  const cut = 'GOAL: Search ready to ship | working Search fast: 0.3 s now; queued Typos forgiven: not started'
  for (const second of [...nothing, cut]) {
    const revised = await asked(running(), [`${TYPO}\n${revision('Typo tolerance')}`, second])
    expect(revised.o?.goal?.text).toBe('Search ready to ship')
    expect(namesOf(revised.o)).toEqual(['Search fast', 'Search results', 'Typo tolerance'])
    expect(servedBy(revised.o, 'Typo tolerance')).toBe('Typo tolerance')
  }

  for (const second of [...nothing, 'MILESTONE: queued | Typos forgiven | not started']) {
    const added = await asked(running(), [`${TYPO}\n${milestone('Typo tolerance')}`, second])
    expect(added.o?.goal?.text).toBe('Fast search with recent notes first')
    expect(namesOf(added.o)).toEqual(['Search fast', 'Search results', 'Typo tolerance'])
    expect(servedBy(added.o, 'Typo tolerance')).toBe('Typo tolerance')
  }

  for (const second of [...nothing, alone('Typo tolerance')]) {
    const lone = await asked(running(), [`${TYPO}\n${alone('Typo tolerance')}`, second])
    expect(namesOf(lone.o)).toEqual(['Search fast', 'Search results', 'Typo tolerance'])
  }

  for (const second of [...nothing, alone('Recent notes first')]) {
    const taken = await asked(running(), [moved('Recency ranking'), second])
    expect(namesOf(taken.o)).toEqual(['Search fast', 'Search results', 'Recency ranking'])
    expect(servedBy(taken.o, 'Recency ranking')).toBe('Recency ranking')
  }
})
