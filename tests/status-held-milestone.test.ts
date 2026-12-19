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

async function asked(first: string, retry = 'NO CHANGE', last = landing()) {
  const prompts: string[] = []
  const answers = [first, retry]
  const { answer } = await askStatus(
    async prompt => {
      prompts.push(prompt ?? PROMPT)
      return { text: answers.shift() ?? null }
    },
    statusRetry({ last, asks: [], tasks: [], now: minutes(0) }, PROMPT),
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
    'DONE: m1 | both branches on main\nSERVES: Editor CI fix | -\nMILESTONE: queued | Docs updated | later',
  )

  expect(r.prompts).toHaveLength(2)
  expect(r.prompts[1]).toContain('leaves m1 open only through Editor CI fix')
  expect(r.milestone?.status).toBe('done')
  expect(r.milestone?.text).toBe('both branches on main')
  expect(r.fix && r.o?.serves[r.fix.id]).toBe('none')
  expect(r.o?.milestones.map(m => m.name)).toEqual(['Remaining branches'])
})

test('a SET for the milestone keeps it open, and a SERVES beside it cannot move the last open work of the milestone away', async () => {
  const r = await asked(`${LANDED}\n${CI_FIX}`, 'SET: m1 | working | CI fix left\nSERVES: Editor CI fix | -')

  expect(r.milestone?.status).toBe('working')
  expect(r.milestone?.text).toBe('CI fix left')
  expect(r.fix && r.o?.serves[r.fix.id]).toBe('m1')
})

test('a subject the answer keeps open for the follow-up fix asks too, and stays with the milestone it serves', async () => {
  const r = await asked(
    'DONE: Export API | on main\nSET: Editor speedups | working | on main, browser test fails',
    'DONE: m1 | both on main\nSERVES: Editor speedups | -',
  )
  const speedups = r.o?.subjects.find(s => s.name === 'Editor speedups')

  expect(r.prompts).toHaveLength(2)
  expect(r.prompts[1]).not.toContain('write SERVES')
  expect(r.milestone?.status).toBe('done')
  expect(speedups && r.o?.serves[speedups.id]).toBe('m1')
})

test('no retry asks while the milestone holds work the answer left alone, or when the answer judged the milestone itself', async () => {
  const untouched = await asked(`DONE: Export API | on main\n${CI_FIX}`)
  const judged = await asked(`${LANDED}\n${CI_FIX}\nSET: m1 | working | CI fix left`)
  const noneFinished = await asked(CI_FIX)

  expect(untouched.prompts).toHaveLength(1)
  expect(judged.prompts).toHaveLength(1)
  expect(noneFinished.prompts).toHaveLength(1)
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

test('a MILESTONE line that keeps the milestone open, or a DROP into work for another milestone, also keeps it open past the work it finished', () => {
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

  expect(restated.milestones[0]?.status).toBe('working')
  expect(folded.milestones[0]?.status).toBe('working')
  expect(folded.goal?.metAt).toBeNull()
})
