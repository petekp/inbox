import { describe, expect } from 'claude-code/testing'
import { absenceOf } from '../core/domain/presence'
import {
  AWAY_SENTENCES,
  AWAY_WORK_CHARS,
  awayPrompt,
  checkedSentences,
  parseAwaySentences,
} from '../core/domain/away-sentences'
import type { Milestone, SessionStatus } from '../types'
import { noteOf, said, withNote } from './away-helpers'
import { LEFT, NOW, sessionOf, statusOf } from './steps-helpers'
import { test } from './test-with-timeout'

const work = (more: Partial<Milestone>): SessionStatus => {
  const o = statusOf([['Offline sync', 'done']], LEFT + 1000)

  return { ...o, milestones: o.milestones.map(m => ({ ...m, text: 'edits made offline are kept', ...more })) }
}
const kept = (text: string, o: SessionStatus, kind: 'use-now' | 'next' | 'went-wrong' = 'use-now') =>
  checkedSentences([said(kind, ['m1'], text)], o).length === 1

describe('the answer that says what changed', () => {
  test('gives at most three sentences, each with its kind and its work', () => {
    const line = (n: number) => `USE | m${n}, s${n} | You can do thing ${n}`
    const answer = parseAwaySentences(['Here you go:', ...[1, 2, 3, 4].map(line)].join('\n'))
    expect(answer).toHaveLength(AWAY_SENTENCES)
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
