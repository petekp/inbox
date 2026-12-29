import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { askStatus } from '../core/domain/status'
import { setTypedGoal } from '../core/domain/status-goal-ops'
import { applyStatus } from '../core/domain/status-ops'
import { statusRetry } from '../core/domain/status-retry'
import { upgradeStatus } from '../core/domain/status-upgrade'
import { goalBlock, linked, MIN, NEW_WORK, NEXT } from './status-goal-gate-world'
import { after } from './status-helpers'
import type { SessionStatus } from '../types'

test('a GOAL that cuts part of an inferred goal replaces it while its work is open, and the kept milestones keep their work', () => {
  const o = after(linked(), 'SET: m2 | working | crash fix in review', 22 * MIN)
  const at = 25 * MIN
  const cut = 'GOAL: Notes 2.5 on the web | done Sync fixed; working Cleanup done; queued Web release live'
  const revised = after(o, `${cut}\nSERVES: s2 | -`, at)
  const cleanup = revised.milestones.find(m => m.name === 'Cleanup done')!

  expect(revised.goal).toMatchObject({ text: 'Notes 2.5 on the web', was: 'Notes 2.5 in the store', setAt: at })
  expect(revised.milestones.map(m => m.name)).toEqual(['Sync fixed', 'Cleanup done', 'Web release live'])
  expect(cleanup).toMatchObject({ text: 'crash fix in review' })
  expect(revised.serves).toEqual({ s1: cleanup.id, s2: 'none' })
  expect(after(o, cut, at).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s2'] })
  expect(goalBlock(after(o, cut, at), at)?.split('\n')[1]).toBe(
    "GOAL refused: it leaves this open work with no open milestone: Widget polish. If the person cut that work's milestone, write GOAL again with SERVES: s2 | - in the same answer. If that work is done, write DONE for it, then GOAL again. Else keep the goal and write no GOAL.",
  )
  expect(upgradeStatus(after(o, cut, at))?.goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s2'] })
  expect(after(o, `${cut}\nSERVES: s2 | Cleanup done`, at).serves).toEqual({ s1: cleanup.id, s2: cleanup.id })
})

test('a GOAL that cuts part of an inferred goal places work by the id of a kept milestone', () => {
  const o = after(linked(), 'SET: m2 | working | crash fix in review', 22 * MIN)
  const at = 25 * MIN
  const cut =
    'GOAL: Notes 2.5 on the web | done Sync fixed; working Cleanup done; queued Web release live; queued 2.5 published'
  const revised = after(o, `${cut}\nSERVES: s2 | m2\nNEXT: m4`, at)
  const cleanup = revised.milestones.find(m => m.name === 'Cleanup done')
  if (!cleanup) throw new Error('the revised goal lost a milestone it names')

  expect(revised.goal).toMatchObject({ text: 'Notes 2.5 on the web', setAt: at })
  expect(revised.serves).toEqual({ s1: cleanup.id, s2: cleanup.id })
  expect(revised.milestones.filter(m => m.status === 'queued').map(m => m.name)).toEqual([
    '2.5 published',
    'Web release live',
  ])
})

test('a milestone the GOAL line names dropped is cut and holds no work, and one it names done or the answer finished is not cut', () => {
  const o = linked()
  const at = 25 * MIN
  const dropped =
    'GOAL: Notes 2.5 on the web | done Sync fixed; working Cleanup done; dropped Widgets in; queued 2.5 published'
  const revised = after(o, `${dropped}\nSERVES: s2 | -`, at)
  const finished = 'GOAL: Notes 2.5 shipped | working Widgets in; queued 2.5 published; queued Launch post'
  const doneNamed = 'GOAL: Notes 2.5 on the web | done Cleanup done; queued Widgets in; queued Web release live'

  expect(revised.goal?.text).toBe('Notes 2.5 on the web')
  expect(revised.serves).toEqual({ s1: revised.milestones.find(m => m.name === 'Cleanup done')!.id, s2: 'none' })
  expect(after(o, dropped, at).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s2'] })
  expect(after(o, `DONE: s1 | merged\n${finished}`, at).goalRefused).toEqual({ line: 'goal', why: 'no-work' })
  expect(after(o, `DONE: m2 | merged\n${finished}`, at).goalRefused).toEqual({ line: 'goal', why: 'work-open' })
  expect(after(o, doneNamed, at).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s1'] })
  expect(after(o, `DROP: m4 | cut\n${doneNamed.replace('done Cleanup', 'working Cleanup')}`, at).goal?.text).toBe(
    'Notes 2.5 on the web',
  )
})

test('a GOAL that adds an outcome to an inferred goal with open work revises it, naming each kept milestone again', () => {
  const o = linked()
  const at = 25 * MIN
  const added =
    'GOAL: Notes 2.5 with widgets in the store | done Sync fixed; working Cleanup done; queued Widgets in; queued 2.5 published; queued Tour built'
  const tour = 'NEW: queued | Onboarding tour | not started\nSERVES: Onboarding tour | Tour built'
  const revised = after(o, `${added}\n${tour}`, at)
  const id = (name: string) => revised.milestones.find(m => m.name === name)?.id

  expect(revised.goal).toMatchObject({ text: 'Notes 2.5 with widgets in the store', setAt: at })
  expect(revised.milestones.map(m => m.name)).toContain('Tour built')
  expect(revised.serves).toEqual({ s1: id('Cleanup done'), s2: id('Widgets in'), s3: id('Tour built') })
  expect(after(o, added, at).goalRefused).toEqual({ line: 'goal', why: 'no-work' })
  expect(
    after(o, 'GOAL: Notes 2.5 out | done Sync fixed; working Cleanup done; queued Widgets in; queued 2.5 published', at)
      .goal?.text,
  ).toBe('Notes 2.5 in the store')
})

test('a GOAL refused for adding a milestone with no work is asked once more for SERVES lines, and with them the first GOAL line revises the goal', async () => {
  const o = linked()
  const at = 25 * MIN
  const added =
    'GOAL: Notes 2.5 with a tour in the store | done Sync fixed; working Cleanup done; queued Widgets in; queued 2.5 published; queued Tour built'
  const tour = 'NEW: queued | Onboarding tour | not started\nSERVES: Onboarding tour | Tour built'
  const asked = async (first: string, retry: string) => {
    const prompts: string[] = []
    const answers = [first, retry]
    const { answer } = await askStatus(
      async prompt => {
        prompts.push(prompt ?? '<prompt>')
        return { text: answers.shift() ?? null }
      },
      statusRetry({ last: o, asks: [], tasks: [], now: at }, '<prompt>', 'reply'),
    )
    return { prompts, o: answer && applyStatus(o, answer, at, new Set()) }
  }
  const served = await asked(added, `${tour}\nGOAL: Notes 2.5 out | working Tour built\nSET: s2 | queued | later`)
  const kept = await asked(added, 'NO CHANGE')
  const tourBuilt = served.o?.milestones.find(m => m.name === 'Tour built')

  expect(served.prompts).toHaveLength(2)
  expect(served.prompts[1]).toContain('it adds "Tour built" to the goal')
  expect(served.o?.goal).toMatchObject({ text: 'Notes 2.5 with a tour in the store', setAt: at })
  expect(served.o?.subjects.find(s => s.name === 'Onboarding tour')?.id).toBe('s3')
  expect(served.o?.serves.s3).toBe(tourBuilt?.id)
  expect(served.o?.subjects.find(s => s.id === 's2')?.status).toBe('waits-on-other')
  expect(kept.o?.goal?.text).toBe('Notes 2.5 in the store')
  expect(kept.o?.goalRefused).toEqual({ line: 'goal', why: 'no-work' })
  expect((await asked(`${added}\n${tour}`, 'NO CHANGE')).prompts).toHaveLength(1)
})

test('a GOAL refused for renaming every milestone that holds open work while it adds one is asked to name them again, and the second GOAL replaces the first only when it applies', async () => {
  const o = linked()
  const at = 25 * MIN
  const renames = 'done Sync fixed; working Crash fixed; queued Widgets shipped'
  const moved = 'SERVES: s1 | Crash fixed\nSERVES: s2 | Widgets shipped'
  const renamed = `GOAL: Notes 2.5 on the web | ${renames}; queued Web release live\n${moved}`
  const onlyRenamed = `GOAL: Notes 2.5 crash-free | ${renames}; queued 2.5 published\n${moved}`
  const again = [
    'GOAL: Notes 2.5 on the web | done Sync fixed; working Cleanup done; queued Widgets in; queued Web release live',
    'NEW: queued | Web build | not started',
    'SERVES: Web build | Web release live',
  ].join('\n')
  const asked = async (first: string, retry: string) => {
    const prompts: string[] = []
    const answers = [first, retry]
    const { answer } = await askStatus(
      async prompt => {
        prompts.push(prompt ?? '<prompt>')
        return { text: answers.shift() ?? null }
      },
      statusRetry({ last: o, asks: [], tasks: [], now: at }, '<prompt>', 'reply'),
    )
    return { prompts, o: answer && applyStatus(o, answer, at, new Set()) }
  }
  const revised = await asked(renamed, again)
  const kept = await asked(renamed, 'NO CHANGE')
  const unasked = await asked(onlyRenamed, again)

  expect(revised.prompts[1]).toContain(
    'it leaves out "Cleanup done", "Widgets in", which still hold open work: Launch crash, Widget polish',
  )
  expect(revised.prompts[1]).toContain('It adds "Web release live" with no work')
  expect(revised.o?.goal).toMatchObject({ text: 'Notes 2.5 on the web', setAt: at })
  expect(revised.o?.milestones.map(m => m.name)).toEqual([
    'Sync fixed',
    'Cleanup done',
    'Widgets in',
    'Web release live',
  ])
  expect(kept.o?.goal?.text).toBe('Notes 2.5 in the store')
  expect(kept.o?.goalRefused).toEqual(after(o, renamed, at).goalRefused)
  expect(unasked.prompts).toHaveLength(1)
  expect(unasked.o?.goal?.text).toBe('Notes 2.5 in the store')
})

test('a GOAL that adds a milestone with work revises an inferred goal whose last open work the same answer finished, and a GOAL that only renames a queued milestone does not', () => {
  const o = linked()
  const at = 25 * MIN
  const finished = 'DONE: s1 | merged\nDONE: s2 | merged'
  const tour = 'NEW: queued | Onboarding tour | not started\nSERVES: Onboarding tour | Tour built'
  const added =
    'GOAL: Notes 2.5 with a tour, published | done Sync fixed; done Cleanup done; done Widgets in; queued Tour built; queued 2.5 published'
  const revised = after(o, `${finished}\n${added}\n${tour}`, at)
  const tourBuilt = revised.milestones.find(m => m.name === 'Tour built')
  if (!tourBuilt) throw new Error('the revised goal lost the milestone it adds')
  const keepsNoOpenMilestone =
    'GOAL: Notes 2.5 with a tour | done Sync fixed; done Cleanup done; done Widgets in; queued Tour built'
  const withLaunchPost = after(o, 'MILESTONE: queued | Launch post | not started', 21 * MIN)
  const renamesOnly =
    'GOAL: Notes 2.5 out | done Sync fixed; done Cleanup done; done Widgets in; queued 2.5 published; queued Launch post up'
  const otherWork = 'NEW: queued | Onboarding tour | not started\nSERVES: Onboarding tour | -'
  if (!o.goal) throw new Error('the fixture has no goal')
  const typed = { ...o, goal: { ...o.goal, source: 'typed' as const } }

  const milestoneId = (name: string) => revised.milestones.find(m => m.name === name)?.id

  expect(revised.goal).toMatchObject({ text: 'Notes 2.5 with a tour, published', setAt: at })
  expect(revised.serves).toEqual({ s1: milestoneId('Cleanup done'), s2: milestoneId('Widgets in'), s3: tourBuilt.id })
  expect(after(o, `${finished}\n${added}`, at).goalRefused).toEqual({ line: 'goal', why: 'no-work' })
  expect(after(o, `${finished}\n${keepsNoOpenMilestone}\n${tour}`, at).goalRefused).toEqual({
    line: 'goal',
    why: 'moved',
  })
  expect(after(withLaunchPost, `${finished}\n${renamesOnly}\n${otherWork}`, at).goalRefused).toEqual({
    line: 'goal',
    why: 'moved',
  })
  expect(after(typed, `${finished}\n${added}\n${tour}`, at).goalRefused).toEqual({ line: 'goal', why: 'typed' })
})

test('a GOAL that revises an inferred goal keeps each done subject under the done milestone it names again, and a goal after a met one takes no done work', () => {
  const o = after(linked(), 'DONE: s1 | merged', 22 * MIN)
  const at = 25 * MIN
  const cut =
    'GOAL: Notes 2.5 on the web | done Sync fixed; done Cleanup done; queued Widgets in; queued Web release live'
  const revised = after(o, cut, at)
  const before = o.milestones.find(m => m.name === 'Cleanup done')
  const cleanup = revised.milestones.find(m => m.name === 'Cleanup done')
  const widgets = revised.milestones.find(m => m.name === 'Widgets in')
  if (!before || !cleanup || !widgets) throw new Error('a goal lost a milestone it names')
  const met = after(linked(), 'DONE: s1 | merged\nDONE: s2 | merged\nDONE: m4 | published', 22 * MIN)
  const nextGoal = after(
    met,
    `${NEW_WORK}\nGOAL: Notes 2.6 on TestFlight | done Cleanup done; working Share extension in; queued 2.6 beta up`,
    30 * MIN,
  )

  expect(before).toMatchObject({ status: 'done', closedAt: 22 * MIN })
  expect(revised.goal).toMatchObject({ text: 'Notes 2.5 on the web', setAt: at })
  expect(revised.serves).toEqual({ s1: cleanup.id, s2: widgets.id })
  expect(cleanup).toMatchObject({ status: 'done', closedAt: 22 * MIN })
  const finishedHere = after(
    linked(),
    `DONE: s1 | merged\n${cut.replace('done Cleanup done', 'working Cleanup done: store build left')}`,
    at,
  )
  const open = finishedHere.milestones.find(m => m.name === 'Cleanup done')
  expect(finishedHere.goal?.text).toBe('Notes 2.5 on the web')
  expect(open).toMatchObject({ status: 'working', text: 'store build left', closedAt: null })
  expect(finishedHere.serves.s1).toBe(open?.id)
  expect(met.goal?.metAt).toBe(22 * MIN)
  expect(nextGoal.goal?.text).toBe('Notes 2.6 on TestFlight')
  expect(nextGoal.serves).toEqual({})
})

test('a GOAL that sets a new goal closes a milestone it writes as open once the same answer finished all its work', () => {
  const met = after(linked(), 'DONE: s1 | merged\nDONE: s2 | merged\nDONE: m4 | published', 22 * MIN)
  const shared = after(met, NEW_WORK, 25 * MIN)
  const o = after(shared, `DONE: s3 | merged\n${NEXT}\nSERVES: s3 | Share extension in`, 30 * MIN)
  const share = o.milestones.find(m => m.name === 'Share extension in')

  expect(o.goal?.text).toBe('Notes 2.6 on TestFlight')
  expect(share).toMatchObject({ status: 'done', closedAt: 30 * MIN })
  expect(o.serves.s3).toBe(share?.id)
})

test('a GOAL that cuts and adds nothing or names none of the open work does not replace a goal with open work, and one that renames a milestone must send its work to Other work', () => {
  const o = linked()
  const at = 25 * MIN
  const renamed =
    'GOAL: Notes 2.5 on the web | working Cleanup done; queued Widgets shipped\nSERVES: s2 | Widgets shipped'
  const reworded = [
    'GOAL: Notes 2.5 out | working Cleanup done; queued Widgets shipped; queued 2.5 published',
    'SERVES: s1 | Cleanup done',
    'SERVES: s2 | Widgets shipped',
  ].join('\n')
  const unrelated = `${NEW_WORK}\n${NEXT}\nSERVES: s1 | -\nSERVES: s2 | -`
  const typed = { ...o, goal: { ...o.goal!, source: 'typed' as const } }
  const cut = 'GOAL: Notes 2.5 on the web | working Cleanup done; queued Web release live\nSERVES: s2 | -'

  expect(after(o, renamed, at).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s2'] })
  expect(after(o, reworded, at).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s2'] })
  expect(after(o, unrelated, at).goalRefused).toEqual({ line: 'goal', why: 'work-open' })
  expect(after(typed, `${NEW_WORK}\n${cut}`, at).goalRefused).toEqual({ line: 'goal', why: 'typed' })
  expect(after(o, `${cut}\n${cut.replace('the web', 'the web and iPad')}`, at).goal?.text).toBe('Notes 2.5 on the web')
})

test('the answer that reads a typed goal starts a queued milestone whose linked work runs, and closes one whose linked work it closes', () => {
  const typed = setTypedGoal(linked(), 'Notes 2.6 on TestFlight', 25 * MIN)
  const answered = after(
    typed,
    [
      'MILESTONE: queued | Crash gone | not started',
      'MILESTONE: queued | Widgets ready | handed off',
      'MILESTONE: queued | 2.6 beta up | not started',
      'SERVES: s1 | Crash gone',
      'SERVES: s2 | Widgets ready',
      'DONE: s2 | widget polish merged',
    ].join('\n'),
    30 * MIN,
  )

  expect(answered.milestones.map(m => [m.name, m.status])).toEqual([
    ['Crash gone', 'working'],
    ['Widgets ready', 'done'],
    ['2.6 beta up', 'queued'],
  ])
})

test('the answer that reads a typed goal keeps a milestone of the goal before through MILESTONE with its name, and a DONE line closes it without keeping it', () => {
  const typed = setTypedGoal(linked(), 'Notes 2.6 on TestFlight', 25 * MIN)
  const betaUp = 'MILESTONE: queued | 2.6 beta up | not started'
  const closed = after(
    typed,
    `DONE: m2 | crash fix merged\nMILESTONE: working | Share extension in | links make notes\n${betaUp}`,
    30 * MIN,
  )
  const onlyClosed = after(typed, 'DONE: m2 | crash fix merged', 30 * MIN)
  const kept = after(typed, `MILESTONE: done | Cleanup done | crash fix merged\n${betaUp}`, 30 * MIN)

  expect(closed.milestones.map(m => m.name)).toEqual(['Share extension in', '2.6 beta up'])
  expect(onlyClosed.milestones).toEqual([])
  expect(onlyClosed.goal).toMatchObject({ text: 'Notes 2.6 on TestFlight', isAwaitingMilestones: true, metAt: null })
  expect(kept.milestones.map(m => [m.name, m.status])).toEqual([
    ['Cleanup done', 'done'],
    ['2.6 beta up', 'queued'],
  ])
})

async function askedTwice(o: SessionStatus, first: string, retry: string, at: number) {
  const prompts: string[] = []
  const answers = [first, retry]
  const { answer, text } = await askStatus(
    async prompt => {
      prompts.push(prompt ?? '<prompt>')
      return { text: answers.shift() ?? null }
    },
    statusRetry({ last: o, asks: [], tasks: [], now: at }, '<prompt>', 'reply'),
  )
  return { prompts, text, o: answer && applyStatus(o, answer, at, new Set()) }
}

test('the unserved ask keeps work its second answer started and finished as done, and keeps its lines only when the goal then applies', async () => {
  const o = linked()
  const at = 25 * MIN
  const added =
    'GOAL: Notes 2.5 with a tour in the store | done Sync fixed; working Cleanup done; queued Widgets in; queued 2.5 published; queued Tour built'
  const copy = 'NEW: done | Tour copy | written'
  const served = await askedTwice(
    o,
    added,
    `NEW: queued | Onboarding tour | not started\nSERVES: Onboarding tour | Tour built\n${copy}\nSERVES: Tour copy | Tour built`,
    at,
  )
  const onlyFinished = await askedTwice(
    o,
    added,
    'NEW: done | Onboarding tour | built\nSERVES: Onboarding tour | Tour built',
    at,
  )

  expect(served.o?.goal).toMatchObject({ text: 'Notes 2.5 with a tour in the store', setAt: at })
  expect(served.o?.subjects.find(s => s.name === 'Tour copy')?.status).toBe('done')
  expect(served.text).toContain(copy)
  expect(onlyFinished.prompts).toHaveLength(2)
  expect(onlyFinished.o?.goal?.text).toBe('Notes 2.5 in the store')
  expect(onlyFinished.o?.subjects.map(s => s.name)).toEqual(['Launch crash', 'Widget polish'])
  expect(onlyFinished.text).toBe(added)
})

test('a milestone the left-out ask names is not also asked whether its outcome came true', async () => {
  const o = after(linked(), 'NEW: working | Crash report | logs collected\nSERVES: Crash report | m2', 22 * MIN)
  const first = [
    'DONE: s1 | fix merged',
    'SET: s3 | working | logs read',
    'GOAL: Notes 2.5 on the web | done Sync fixed; queued Web release live',
    'NEW: queued | Web build | not started',
    'SERVES: Web build | Web release live',
  ].join('\n')
  const { prompts } = await askedTwice(o, first, 'NO CHANGE', 25 * MIN)

  expect(prompts[1]).toContain('it leaves out "Cleanup done", "Widgets in"')
  expect(prompts[1]).not.toContain('Did the exchange show that outcome came true?')
})
