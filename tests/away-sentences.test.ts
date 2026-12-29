import { describe, expect } from 'claude-code/testing'
import { absenceOf } from '../core/domain/presence'
import {
  AWAY_SENTENCES,
  AWAY_WORK_CHARS,
  awayPrompt,
  checkedSentences,
  currentSentences,
  parseAwaySentences,
} from '../core/domain/away-sentences'
import { hasUncoveredChange } from '../core/domain/away-note'
import { removeGoal, setTypedGoal } from '../core/domain/status-goal-ops'
import { upgradeStatus } from '../core/domain/status-upgrade'
import type { Milestone, SessionStatus } from '../types'
import { noteOf, said, withNote } from './away-helpers'
import { LEFT, NOW, sessionOf, statusOf } from './steps-helpers'
import { linked, MIN } from './status-goal-gate-world'
import { after } from './status-helpers'
import { test } from './test-with-timeout'

const work = (more: Partial<Milestone>): SessionStatus => {
  const o = statusOf([['Offline sync', 'done']], LEFT + 1000)

  return { ...o, milestones: o.milestones.map(m => ({ ...m, text: 'edits made offline are kept', ...more })) }
}
const goalOf = (text: string): SessionStatus['goal'] => {
  const { goal } = setTypedGoal(statusOf([]), text, LEFT)

  return goal && { ...goal, isAwaitingMilestones: false }
}
const kept = (text: string, o: SessionStatus, kind: 'use-now' | 'next' | 'went-wrong' = 'use-now') =>
  checkedSentences([said(kind, ['m1'], text)], o).length === 1

describe('the answer that says what changed', () => {
  test('gives each sentence with its kind and its work, and at most three are kept', () => {
    const line = (n: number) => `USE | m${n}, s${n} | You can do thing ${n}`
    const answer = parseAwaySentences(['Here you go:', ...[1, 2, 3, 4].map(line)].join('\n'))
    expect(answer).toHaveLength(4)
    const four = [1, 2, 3, 4].map(n => said('use-now', ['m1'], `Offline edits are kept, part ${n}.`))
    expect(checkedSentences(four, work({}))).toEqual(four.slice(0, AWAY_SENTENCES))
    expect(answer?.[0]).toEqual({ kind: 'use-now', cites: ['m1', 's1'], text: 'You can do thing 1.' })
    expect(parseAwaySentences('- WRONG | m1 | Sync fails.')).toEqual([said('went-wrong', ['m1'], 'Sync fails.')])
  })

  test('says that nothing matters, or cannot be read', () => {
    expect(parseAwaySentences('NOTHING')).toEqual([])
    for (const answer of ['', 'Sync works now.', 'Nothing much happened here, sorry.'])
      expect(parseAwaySentences(answer)).toBeNull()
  })
})

describe('a sentence is kept only when the saved work bears it out', () => {
  test('it names the work in more than its label, and cites work that is there', () => {
    expect(kept('Your offline edits now survive a restart.', work({}))).toBe(true)
    expect(kept('Offline sync.', work({}))).toBe(false)
    expect(kept('Billing is faster now.', work({}))).toBe(false)
    expect(checkedSentences([said('use-now', ['m1', 'm9'], 'Offline edits are kept.')], work({}))).toEqual([])
  })

  test('it says that they can use only what has reached them', () => {
    const text = 'Your offline edits are kept.'
    expect(kept(text, work({ stillNeeds: 'the next release' }))).toBe(false)
    expect(kept(text, work({ text: 'edits made offline are kept, merged but not installed' }))).toBe(false)
    expect(kept(text, work({ status: 'working', closedAt: null }))).toBe(false)
    expect(kept('Offline edits reach you after an update.', work({ stillNeeds: 'the next release' }), 'next')).toBe(
      true,
    )
    expect(kept('Offline edits still get lost.', work({}), 'went-wrong')).toBe(false)
  })

  test('it says released, and a version, only when the saved work does', () => {
    expect(kept('Offline edits are kept in the released app.', work({}))).toBe(false)
    expect(kept('Offline edits are kept from 2.4.1 on.', work({ text: 'released in 2.4.0' }))).toBe(false)
    expect(kept('Offline sync is released in 2.4.1.', work({ text: 'released in v2.4.1' }))).toBe(true)
    const release = work({ name: 'Release checks', text: 'all pass' })
    expect(kept('The release passed its checks and is released.', release)).toBe(false)
  })

  test('what comes next or went wrong may name the version the goal or a reply about that work names, and what they can use may not', () => {
    const goal = goalOf('Release version 3.2')
    const o = { ...work({ status: 'working', closedAt: null }), goal }
    const reply = (text: string) => [{ at: LEFT, text }]
    const isKept = (kind: 'next' | 'went-wrong', text: string, pieces = reply('')) =>
      checkedSentences([said(kind, ['m1'], text)], o, pieces).length === 1
    for (const kind of ['next', 'went-wrong'] as const) {
      expect(isKept(kind, 'Version 3.2 still loses offline edits.')).toBe(true)
      expect(isKept(kind, 'Version 3.3 still loses offline edits.')).toBe(false)
      for (const there of [
        'You can now use 3.2',
        'You now have version 3.2',
        'Version 3.2 is ready',
        'Version 3.2 works now',
        'Version 3.2 came out',
        'Version 3.2 needs nothing more',
        "Version 3.2 doesn't lose photos",
      ])
        expect(isKept(kind, `${there}, but offline edits get lost.`)).toBe(false)
      for (const there of ['it is out now', 'you can use it now'])
        expect(isKept(kind, `Version 3.2 loses offline edits, but ${there}.`)).toBe(false)
      expect(isKept(kind, 'Coming from 3.1 loses offline edits.', reply('Sync from 3.1 loses edits.'))).toBe(true)
      expect(isKept(kind, 'Coming from 3.1 loses offline edits.', reply('Billing 3.1 is slow.'))).toBe(false)
    }
    expect(kept('Version 3.2 keeps your offline edits.', { ...work({}), goal })).toBe(false)
    const inReply = [said('use-now', ['m1'], 'Version 3.2 keeps your offline edits.')]
    expect(checkedSentences(inReply, work({}), reply('Offline sync is in 3.2.'))).toEqual([])
  })

  test('what comes next may say that what the goal names is still to be released, and never that it is', () => {
    const goal = goalOf('Release version 3.2')
    const o = { ...work({ status: 'working', closedAt: null }), goal }
    for (const text of [
      "Version 3.2 isn't released yet: offline edits still get lost.",
      "3.2 can't be released until your offline edits are kept.",
      'Offline edits need a fix before version 3.2 is released.',
    ])
      expect(kept(text, o, 'next')).toBe(true)
    for (const text of [
      'Version 3.2 is released, and offline edits come next.',
      'Offline edits did not work when 3.2 was released.',
      "3.2 isn't released to everyone, but it is released for offline edits.",
    ])
      expect(kept(text, o, 'next')).toBe(false)
    expect(kept("Offline edits aren't installed yet.", o, 'next')).toBe(false)
  })

  test('what went wrong leaves once any of its work is fixed', () => {
    const o = statusOf(
      [
        ['Offline sync', 'done'],
        ['Photo import', 'working'],
      ],
      LEFT + 1000,
    )
    const wrong = (cites: string[]) => said('went-wrong', cites, 'Photos and offline edits get lost.')
    expect(checkedSentences([wrong(['m2'])], o)).toHaveLength(1)
    expect(checkedSentences([wrong(['m1', 'm2'])], o)).toHaveLength(0)
  })
})

describe('work finished under a goal that changed since', () => {
  const WORK = 'NEW: working | Reader | under way\nNEW: queued | Themes | not started'
  const FIRST = 'GOAL: Reader ready to demo | done Offline sync: edits are kept offline; working Photo import'
  const NEXT = 'GOAL: Themes in the shop | queued Theme list; queued Theme prices'
  const synced = said('use-now', ['m1'], 'Your offline edits are kept.')
  const first = () => after(null, `${WORK}\n${FIRST}`, 20)

  test('still counts under the next goal, and after a reload', () => {
    const replaced = after(first(), `DONE: s1 | ready\nDONE: m2 | photos import\nSERVES: s2 | -\n${NEXT}`, 30)
    const typed = setTypedGoal(first(), 'Ship the shop', 30)
    const removed = removeGoal(first(), 30)
    for (const o of [replaced, typed, removed]) {
      expect(o.milestones.some(m => m.id === 'm1' && !o.goal?.isAwaitingMilestones)).toBe(false)
      expect(currentSentences({ sentences: [synced], coversTo: 25 }, o)).toEqual([synced])
      expect(currentSentences({ sentences: [synced], coversTo: 25 }, upgradeStatus(o) ?? o)).toEqual([synced])
    }
  })

  test('leaves when the person does not have it yet, unless the work that finished it says when they do', () => {
    const waits = said('next', ['m1'], 'Your offline edits still wait for an install.')
    const before = first()
    const waiting = (more: Partial<Milestone>) => ({
      ...before,
      milestones: before.milestones.map(m => (m.id === 'm1' ? { ...m, ...more } : m)),
    })
    for (const more of [{ stillNeeds: 'the next install' }, { text: 'merged, not installed' }]) {
      const o = waiting(more)
      expect(currentSentences({ sentences: [waits], coversTo: 25 }, o)).toEqual([waits])
      const next = after(o, `DONE: s1 | ready\nDONE: m2 | photos import\nSERVES: s2 | -\n${NEXT}`, 30)
      expect(currentSentences({ sentences: [waits, synced], coversTo: 25 }, next)).toEqual([])
      const absence = { at: 10, read: null }
      expect(awayPrompt(next, absence, 40)).not.toContain('install')
    }
    const served = after(first(), `SERVES: s1 | m2\nDONE: s1 | ready\nDONE: m2 | photos import`, 25)
    const needy = {
      ...served,
      milestones: served.milestones.map(m => (m.id === 'm2' ? { ...m, stillNeeds: 'the next install' } : m)),
    }
    const byWork = after(needy, `SERVES: s2 | -\n${NEXT}`, 30)
    expect(byWork.subjects.find(s => s.id === 's1')?.stillNeeds).toBe('the next install')
    expect(byWork.pastSteps?.map(m => m.id)).toEqual(['m1'])
  })

  test('does not count as changed when a revised goal names it again, and leaves when that goal opens it again', () => {
    const at = 25 * MIN
    const o = after(linked(), 'SET: m2 | working | crash fix in review', 22 * MIN)
    const revised = (sync: string) =>
      after(
        o,
        `GOAL: Notes 2.5 on the web | ${sync} Sync fixed; working Cleanup done; queued Web release live\nSERVES: s2 | -`,
        at,
      )
    const told = { sentences: [said('use-now', ['m1'], 'Your notes sync again.')], coversTo: at }
    const syncAlone = (x: SessionStatus) => ({ ...x, subjects: [], milestones: x.milestones.slice(0, 1) })
    const left = { at: 24 * MIN, read: null }

    expect(revised('done').goal?.setAt).toBe(at)
    expect(hasUncoveredChange(syncAlone(revised('done')), left, null, at + MIN)).toBe(false)
    expect(currentSentences(told, revised('done'))).toHaveLength(1)
    expect(currentSentences(told, revised('working'))).toEqual([])
  })
})

test('the call reads the work that changed or is open, newest first, within its limit, and the kept replies', () => {
  const steps = Array.from({ length: 200 }, (_, n) => [`Step number ${n}`, 'done'] as [string, 'done'])
  const o = statusOf(steps, LEFT + 1000)
  const milestones = o.milestones.map((m, n) => ({ ...m, changedAt: n === 0 ? LEFT - 1 : LEFT + n, closedAt: null }))
  const s = withNote(
    sessionOf({ ...o, milestones }, o),
    noteOf(LEFT, { pieces: [{ at: NOW, text: 'Sync is fixed.' }] }),
  )
  const absence = absenceOf(s, NOW)
  if (!absence || !s.ledger.overview) throw new Error('the session has no absence')
  const lines = awayPrompt(s.ledger.overview, absence, NOW).split('\n')
  const read = lines.filter(line => /^m\d+ \|/.test(line))

  expect(read[0]).toContain('Step number 199')
  expect(read.join('\n').length).toBeLessThanOrEqual(AWAY_WORK_CHARS)
  expect(lines.some(line => line.includes('Step number 0 '))).toBe(false)
  expect(lines).toContain('- Sync is fixed.')
})
