import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { askStatus, parseStatus } from '../core/domain/status'
import { applyStatus } from '../core/domain/status-ops'
import { statusRetry } from '../core/domain/status-retry'
import { upgradeStatus } from '../core/domain/status-upgrade'
import { goal, milestone, overview, subject } from '../evals/replays/builders'
import { minutes } from '../evals/status-replay'
import type { Milestone, SessionStatus } from '../types'

const PROMPT = '<subjects>\n…\n</subjects>'
const LANDED = 'DONE: Export API | on main\nDONE: Editor speedups | on main'
const CI_FIX = 'NEW: working | Editor CI fix | browser test fails on GitHub\nSERVES: Editor CI fix | m1'

const DOCS = milestone('m2', 'queued', 'Docs published', 'after the branches', -30)

function landing(extra: Milestone[] = []): SessionStatus {
  return overview({
    head: { title: 'Notes app', description: 'Landing the feature branches' },
    subjects: [
      subject('s1', 'working', 'Export API', 'branch open', -30),
      subject('s2', 'working', 'Editor speedups', 'branch open', -30),
    ],
    goal: goal('Feature branches on main', -60),
    milestones: [milestone('m1', 'working', 'Remaining branches', 'two not on main yet', -30), ...extra],
    nextMilestoneId: 2 + extra.length,
    serves: { s1: 'm1', s2: 'm1' },
  })
}

async function asked(first: string, retry = 'NO CHANGE', last = landing(), reads: 'reply' | 'mid-turn' = 'reply') {
  const prompts: string[] = []
  const answers = [first, retry]
  const { answer } = await askStatus(
    async prompt => {
      prompts.push(prompt ?? PROMPT)
      return { text: answers.shift() ?? null }
    },
    statusRetry({ last, asks: [], tasks: [], now: minutes(0) }, PROMPT, reads),
  )
  const o = answer && applyStatus(last, answer, minutes(0), new Set())

  return {
    prompts,
    o,
    milestone: o?.milestones.find(m => m.id === 'm1'),
    fix: o?.subjects.find(s => s.name === 'Editor CI fix'),
  }
}

test('an answer that finishes the work of a milestone and links a follow-up fix to it is asked whether the outcome of the milestone came true, and its DONE and SERVES apply', async () => {
  const r = await asked(
    `${LANDED}\n${CI_FIX}`,
    'DONE: m1 | both branches on main\nSERVES: Editor CI fix | Docs updated.\nMILESTONE: queued | Docs updated | later\nMILESTONE: queued | Store release | later',
  )
  const docs = r.o?.milestones.find(m => m.name === 'Docs updated')

  expect(r.prompts).toHaveLength(2)
  expect(r.prompts[1]).toContain('leaves m1 open only through Editor CI fix')
  expect(r.milestone?.status).toBe('done')
  expect(r.milestone?.text).toBe('both branches on main')
  expect(r.fix && r.o?.serves[r.fix.id]).toBe(docs?.id)
  expect(r.o?.milestones.map(m => m.name)).toEqual(['Remaining branches', 'Docs updated'])
})

test('a retry with no line for the milestone, or a SET, keeps it open, and a SERVES without DONE cannot move its last open work away', async () => {
  const silent = await asked(`${LANDED}\n${CI_FIX}`)
  const r = await asked(`${LANDED}\n${CI_FIX}`, 'SET: m1 | working | CI fix left\nSERVES: Editor CI fix | -')

  expect(silent.prompts).toHaveLength(2)
  expect(silent.milestone?.status).toBe('working')
  expect(silent.milestone?.text).toBe('two not on main yet')
  expect(r.milestone?.status).toBe('working')
  expect(r.milestone?.text).toBe('CI fix left')
  expect(r.fix && r.o?.serves[r.fix.id]).toBe('m1')
})

test('a subject the answer keeps open for the follow-up fix asks too, and a SERVES beside DONE moves it off the done milestone', async () => {
  const r = await asked(
    'DONE: Export API | on main\nSET: Editor speedups | working | on main, browser test fails',
    'DONE: m1 | both on main\nSERVES: Editor speedups | -',
  )
  const speedups = r.o?.subjects.find(s => s.name === 'Editor speedups')

  expect(r.prompts).toHaveLength(2)
  expect(r.prompts[1]).toContain('write SERVES for Editor speedups if its work is not part of that outcome')
  expect(r.milestone?.status).toBe('done')
  expect(speedups && r.o?.serves[speedups.id]).toBe('none')
})

test('no retry asks while the milestone holds work the answer left alone, when the answer judged the milestone itself, or during a turn', async () => {
  const untouched = await asked(`DONE: Export API | on main\n${CI_FIX}`)
  const judged = await asked(`${LANDED}\n${CI_FIX}\nSET: m1 | working | CI fix left`)
  const noneFinished = await asked(CI_FIX)
  const midTurn = await asked(`${LANDED}\n${CI_FIX}`, 'DONE: m1 | both on main', landing(), 'mid-turn')

  expect(untouched.prompts).toHaveLength(1)
  expect(judged.prompts).toHaveLength(1)
  expect(noneFinished.prompts).toHaveLength(1)
  expect(midTurn.prompts).toHaveLength(1)
  expect(midTurn.milestone?.status).toBe('working')
})

test('a retry DONE that names an open subject closes that subject as code reads it, never the milestone of the same name', async () => {
  const last = landing()
  const named = overview({
    ...last,
    subjects: [...last.subjects, subject('s3', 'working', 'Remaining branches', 'tracking the list', -30)],
    nextId: 4,
    serves: { ...last.serves, s3: 'none' },
  })
  const r = await asked(`${LANDED}\n${CI_FIX}`, 'DONE: Remaining branches | both on main', named)

  expect(r.prompts).toHaveLength(2)
  expect(r.o?.subjects.find(s => s.id === 's3')?.status).toBe('working')
  expect(r.milestone?.status).toBe('working')
})

function applied(last: SessionStatus, text: string, at: number): SessionStatus {
  const answer = parseStatus(text)
  const o = answer && applyStatus(last, answer, minutes(at), new Set())
  if (!o) throw new Error(`the answer applied to nothing: ${text}`)
  return o
}

test('a SET that leaves the milestone open while it moves some of its open work away keeps it open past the work it finished, in later answers and after a reload too', () => {
  const kept = applied(
    landing(),
    'DONE: Export API | on main\nSET: m1 | working | still to publish\nSERVES: Editor speedups | -',
    0,
  )
  const reloaded = upgradeStatus(JSON.parse(JSON.stringify(kept)))
  if (!reloaded) throw new Error('the saved Status did not load')
  const later = applied(reloaded, 'NO CHANGE', 5)

  expect(kept.milestones[0]?.status).toBe('working')
  expect(kept.goal?.metAt).toBeNull()
  expect(later.milestones[0]?.status).toBe('working')
  expect(later.milestones[0]?.text).toBe('still to publish')
})

test('a SET beside the DONE for the last linked work of the milestone still closes it, and so does work linked to a kept milestone that closes later', () => {
  const beside = applied(landing(), `${LANDED}\nSET: m1 | working | both landing`, 0)
  const kept = applied(
    landing(),
    'DONE: Export API | on main\nSET: m1 | working | still to publish\nSERVES: Editor speedups | -',
    0,
  )
  const published = applied(kept, 'NEW: working | Store release | uploading\nSERVES: Store release | m1', 5)
  const closed = applied(published, 'DONE: Store release | live in the store', 10)

  expect(beside.milestones[0]?.status).toBe('done')
  expect(published.milestones[0]?.status).toBe('working')
  expect(closed.milestones[0]?.status).toBe('done')
  expect(closed.goal?.metAt).toBe(minutes(10))
})

test('a retry MILESTONE line only adds a milestone, and never moves one the goal holds', async () => {
  const r = await asked(
    `${LANDED}\n${CI_FIX}`,
    'DONE: m1 | both on main\nSERVES: Editor CI fix | Docs published\nMILESTONE: done | Docs published | ready',
    landing([DOCS]),
  )

  expect(r.milestone?.status).toBe('done')
  expect(r.fix && r.o?.serves[r.fix.id]).toBe('m2')
  expect(r.o?.milestones.find(m => m.id === 'm2')?.status).toBe('working')
  expect(r.o?.goal?.metAt).toBeNull()
})

test('a MILESTONE line that keeps the milestone open, or a DROP into work for another milestone, also keeps it open past the work it finished, and a GOAL in that answer finds the goal unmet', () => {
  const restated = applied(
    landing(),
    'DONE: Export API | on main\nMILESTONE: working | Remaining branches | still to publish\nSERVES: Editor speedups | -',
    0,
  )
  const folded = applied(
    landing([DOCS]),
    'NEW: working | Docs pass | writing\nSERVES: Docs pass | m2\nDONE: Export API | on main\nSET: m1 | working | still to publish\nDROP: Editor speedups | folded into the docs pass | INTO Docs pass',
    0,
  )

  const withGoal = applied(
    landing(),
    'NEW: working | Docs pass | writing\nDONE: Export API | on main\nSET: m1 | working | still to publish\nDROP: Editor speedups | folded into the docs pass | INTO Docs pass\nGOAL: Notes 3.0 in the store | queued Search fast; queued Notes 3.0 published\nSERVES: Docs pass | -',
    0,
  )

  expect(restated.milestones[0]?.status).toBe('working')
  expect(folded.milestones[0]?.status).toBe('working')
  expect(folded.goal?.metAt).toBeNull()
  expect(withGoal.goal?.text).toBe('Feature branches on main')
  expect(withGoal.milestones[0]?.status).toBe('working')
})

test('where it stands that says what is under way is asked for once more, and only the lines that then say where the work stands are added', async () => {
  const first =
    'SET: s1 | working | rebase in progress\nSET: s2 | waits-on-other | review running on GitHub\nMILESTONE: working | Remaining branches | merge under way'
  const r = await asked(
    first,
    'SET: Export API | working | rebased, two conflicts left\nSET: s2 | working | not reviewed yet\nMILESTONE: working | Remaining branches | Export API rebased, Editor speedups in review',
  )
  const unchanged = await asked(first, 'SET: s1 | working | rebase still in progress')

  expect(r.prompts).toHaveLength(2)
  expect(r.prompts[1]).toContain(
    'subject Export API: "rebase in progress"; milestone Remaining branches: "merge under way"',
  )
  expect(r.prompts[1]).not.toContain('Editor speedups')
  expect(r.o?.subjects.map(s => [s.status, s.text])).toEqual([
    ['working', 'rebased, two conflicts left'],
    ['waits-on-other', 'review running on GitHub'],
  ])
  expect(r.milestone?.text).toBe('Export API rebased, Editor speedups in review')
  expect(unchanged.o?.subjects.find(s => s.id === 's1')?.text).toBe('rebase in progress')
  expect((await asked('SET: s1 | working | rebased, two conflicts left')).prompts).toHaveLength(1)
})

test('the ask about what is under way also comes during a turn, keeps only a line that leaves the status as the answer gave it, and skips a row the answer only moved', async () => {
  const first = 'SET: s1 | working | rebase in progress'
  const midTurn = await asked(first, 'SET: s1 | working | rebased, two conflicts left', landing(), 'mid-turn')
  const queued = await asked(first, 'SET: s1 | queued | rebase paused')
  const base = landing()
  const inProgress = {
    ...base,
    subjects: base.subjects.map(s => (s.id === 's1' ? { ...s, text: 'rebase in progress' } : s)),
  }
  const planChanged = await asked('WAS: s1 | merge first', 'NO CHANGE', inProgress)

  expect(midTurn.prompts).toHaveLength(2)
  expect(midTurn.o?.subjects.find(s => s.id === 's1')?.text).toBe('rebased, two conflicts left')
  expect(queued.o?.subjects.find(s => s.id === 's1')).toMatchObject({ status: 'working', text: 'rebase in progress' })
  expect(planChanged.prompts).toHaveLength(1)
})
