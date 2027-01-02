import { describe, expect } from 'claude-code/testing'
import { startSuggestion } from '../core/domain/goal-suggestions'
import { absenceOf, AWAY_MS } from '../core/domain/presence'
import {
  AWAY_SENTENCES,
  AWAY_WORK_CHARS,
  awayPrompt,
  checkedSentences,
  currentSentences,
  parseAwaySentences,
} from '../core/domain/away-sentences'
import { hasUncoveredChange } from '../core/domain/away-note'
import { removeGoal, restoreGoal, setTypedGoal } from '../core/domain/status-goal-ops'
import { applyStatus } from '../core/domain/status-ops'
import { notInYet, stepBlocks } from '../core/domain/status-steps'
import { upgradeStatus } from '../core/domain/status-upgrade'
import type { Milestone, SessionStatus } from '../types'
import { noteOf, said, withNote } from './away-helpers'
import { LEFT, NOW, sessionOf, statusOf } from './steps-helpers'
import { linked, MIN } from './status-goal-gate-world'
import { after, NO_ASKS, opsOf } from './status-helpers'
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

  describe('that the person does not have yet', () => {
    const RELEASED = 30 + AWAY_MS
    const waits = said('next', ['m1'], 'Your offline edits still wait for an install.')
    const waiting = (more: Partial<Milestone>) => {
      const o = first()
      return { ...o, milestones: o.milestones.map(m => (m.id === 'm1' ? { ...m, ...more } : m)) }
    }
    const WAITS: Partial<Milestone>[] = [{ stillNeeds: 'the next install' }, { text: 'merged, not installed' }]
    const answeredGoal = (o: SessionStatus) => {
      const read = setTypedGoal(o, 'Ship the shop', 28)
      const answer = opsOf(
        'DONE: m2 | photos import\nMILESTONE: working | Theme list\nMILESTONE: queued | Theme prices',
      )
      const written = applyStatus(read, { kind: 'ops', ops: answer }, 30, NO_ASKS)
      if (written === null) throw new Error('the answer wrote no Status')
      return written
    }
    const CHANGES: Record<string, (o: SessionStatus) => SessionStatus> = {
      replaced: o => after(o, `DONE: s1 | ready\nDONE: m2 | photos import\nSERVES: s2 | -\n${NEXT}`, 30),
      answered: answeredGoal,
      removed: o => removeGoal(o, 30),
      started: o =>
        startSuggestion(
          o,
          { text: 'Shop open', evidence: 'themes are drawn', steps: ['Theme list', 'Theme prices'] },
          30,
        ),
    }
    const cases = WAITS.flatMap(more =>
      Object.entries(CHANGES).map(([how, change]) => ({ how, o: change(waiting(more)) })),
    )

    test('is told of as still to come, in the note, the call and the page', () => {
      for (const { how, o } of cases) {
        const saved = upgradeStatus(JSON.parse(JSON.stringify(o)))
        expect({ how, milestone: o.milestones.some(m => m.id === 'm1') }).toEqual({ how, milestone: false })
        expect(saved?.pastSteps).toEqual(o.pastSteps)
        expect(currentSentences({ sentences: [waits, synced], coversTo: 25 }, o)).toEqual([waits])
        expect(awayPrompt(o, { at: 10, read: null }, 40)).toMatch(/m1 .*still needs: .*install/)
        expect(stepBlocks(o).join('\n')).toMatch(/<not-in>\n(?:.*\n)*m1 \| Offline sync \| .*install/)
      }
    })

    test('is told of as there once it was released while they were away', () => {
      const absence = { at: 40, read: null }
      for (const { o } of cases) {
        expect(hasUncoveredChange(o, absence, null, RELEASED)).toBe(false)
        const released = after(o, 'DONE: m1 | edits are kept offline', RELEASED)
        expect(hasUncoveredChange(released, absence, null, RELEASED + 1)).toBe(true)
        expect(checkedSentences([waits, synced], released)).toEqual([synced])
        expect(awayPrompt(released, absence, RELEASED + 1)).toContain('m1')
        expect(stepBlocks(released).join()).not.toContain('not-in')
        expect(after(released, 'DONE: m1 | edits are kept offline', RELEASED + 2).pastSteps).toEqual(released.pastSteps)
      }
    })

    test('keeps what changed since through an Undo and a later goal', () => {
      const removed = after(removeGoal(waiting({ stillNeeds: 'the next install' }), 30), 'DONE: m1 | installed', 50)
      const back = restoreGoal(removed)
      expect(back.milestones.find(m => m.id === 'm1')).toMatchObject({ text: 'installed', changedAt: 50 })
      expect(back.milestones.find(m => m.id === 'm1')?.stillNeeds).toBeUndefined()

      const open = after(back, 'DONE: m2 | photos import\nSERVES: s2 | -\n' + NEXT, 60)
      expect(hasUncoveredChange(open, { at: 40, read: null }, null, 55)).toBe(true)
    })

    test('is left out while the work that finished it says when they do', () => {
      const served = after(
        first(),
        `SERVES: s1 | m2\nDONE: s1 | ready\nDONE: m2 | photos import | the next install`,
        25,
      )
      for (const o of [
        after(served, `SERVES: s2 | -\n${NEXT}`, 30),
        after(setTypedGoal(served, 'Ship the shop', 28), 'MILESTONE: working | Theme list', 30),
        removeGoal(served, 30),
      ]) {
        expect(o.subjects.find(s => s.id === 's1')?.stillNeeds).toBe('the next install')
        expect(o.pastSteps?.map(m => m.id)).toEqual(['m1'])
      }
    })

    test('stays beside an open step of its name, and leaves once that one is done', () => {
      const open = after(
        waiting({ stillNeeds: 'the next install' }),
        `DONE: s1 | ready\nDONE: m2 | photos import\nSERVES: s2 | -\nGOAL: Themes in the shop | working Offline sync; queued Theme list`,
        30,
      )
      for (const o of [open, removeGoal(open, 40)])
        expect(notInYet(o)).toEqual([{ id: 'm1', name: 'Offline sync', stillNeeds: 'the next install' }])

      const replaced = after(open, 'DONE: m3 | syncs again', 40)
      for (const o of [replaced, removeGoal(replaced, 50)]) expect(notInYet(o)).toEqual([])
    })

    test('stays when many later steps that the person has fill the list', () => {
      const [step] = first().milestones
      if (!step) throw new Error('the goal has no step')
      const later = Array.from({ length: 20 }, (_, n) => ({ ...step, id: `m${n + 50}`, name: `Step ${n}` }))
      const o = { ...removeGoal(waiting({ stillNeeds: 'the next install' }), 30), milestones: later }
      expect(notInYet(removeGoal({ ...o, goal: first().goal }, 40)).map(x => x.id)).toEqual(['m1'])
    })

    test('is listed once, as the work that finished it, and never as there, while a typed goal waits and after', () => {
      const lines = 'SERVES: s1 | m2\nDONE: s1 | ready | the next install\nDONE: m2 | photos import'
      const typed = setTypedGoal(after(first(), lines, 25), 'Ship the shop', 28)
      const written = after(typed, 'MILESTONE: working | Theme list', 30)
      const keepsIt = after(typed, 'MILESTONE: done | Photo import\nMILESTONE: working | Theme list', 30)
      for (const o of [typed, written, keepsIt]) expect(notInYet(o).map(x => x.id)).toEqual(['s1'])
      expect(written.pastSteps?.map(m => m.id)).toEqual(['m1'])
    })

    test('is told of when it finishes, or proves not to be there yet, while a typed goal waits', () => {
      const finish = 'DONE: m2 | photos import | the next release'
      const inUse = after(first(), 'DONE: m2 | photos import', 25)
      const readAt = first().goal?.setAt ?? null
      for (const before of [first(), inUse]) {
        const typed = setTypedGoal(before, 'Ship the shop', 28)
        const late = applyStatus(typed, { kind: 'ops', ops: opsOf(finish) }, 29, NO_ASKS, readAt)
        if (late === null) throw new Error('the answer wrote no Status')
        const written = after(late, 'MILESTONE: working | Theme list', 30)
        for (const o of [late, written]) expect(notInYet(o).map(x => x.id)).toEqual(['m2'])
      }
    })

    test('is not told of as there when its work finished just after the person typed a goal', () => {
      const before = after(first(), 'SERVES: s1 | m2', 25)
      const typed = setTypedGoal(before, 'Ship the shop', 28)
      const finish = opsOf('DONE: s1 | ready | the next release\nDONE: m2 | photos import')
      const late = applyStatus(typed, { kind: 'ops', ops: finish }, 29, NO_ASKS, before.goal?.setAt ?? null)
      if (late === null) throw new Error('the answer wrote no Status')
      const written = after(late, 'MILESTONE: working | Theme list', 30)
      const there = said('use-now', ['m2'], 'You can import photos.')
      expect(currentSentences({ sentences: [there], coversTo: 29 }, written)).toEqual([])
      expect(notInYet(written).map(x => x.id)).toEqual(['s1'])
    })

    test('stays when an earlier build typed the goal', () => {
      const typed = setTypedGoal(after(first(), 'DONE: m2 | photos import | the next release', 25), 'Ship the shop', 28)
      const older = upgradeStatus(
        JSON.parse(JSON.stringify({ ...typed, serves: {}, pastSteps: typed.pastSteps?.filter(m => !m.stillNeeds) })),
      )
      const written = after(older, 'MILESTONE: working | Theme list', 30)
      for (const o of [older, written]) expect(o && notInYet(o).map(x => x.id)).toEqual(['m2'])
    })
  })

  test('keeps the time it finished when a revised goal is followed by a typed one', () => {
    const o = after(linked(), 'SET: m2 | working | crash fix in review', 22 * MIN)
    const revised = { ...o, goal: o.goal && { ...o.goal, setAt: 40 * MIN } }
    const carried = revised.milestones.map(m =>
      m.status === 'done' ? { ...m, closedAt: 15 * MIN, changedAt: 40 * MIN } : m,
    )
    const typed = setTypedGoal({ ...revised, milestones: carried }, 'Ship the shop', 60 * MIN)
    const answered = after(typed, 'MILESTONE: working | Theme list', 70 * MIN)
    expect(typed.pastSteps?.length).toBeGreaterThan(0)
    expect(answered.pastSteps).toEqual(typed.pastSteps)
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
