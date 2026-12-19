import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { askStatus } from '../core/domain/status'
import { applyStatus } from '../core/domain/status-ops'
import { statusRetry } from '../core/domain/status-retry'
import { goal, milestone, overview, subject } from '../evals/replays/builders'
import { minutes } from '../evals/status-replay'
import type { SessionStatus } from '../types'

const PROMPT = '<subjects>\n…\n</subjects>'
const LANDED = 'DONE: Export API | on main\nDONE: Editor speedups | on main'
const CI_FIX = 'NEW: working | Editor CI fix | browser test fails on GitHub\nSERVES: Editor CI fix | m1'

function landing(): SessionStatus {
  return overview({
    head: { title: 'Notes app', description: 'Landing the feature branches' },
    subjects: [
      subject('s1', 'working', 'Export API', 'branch open', -30),
      subject('s2', 'working', 'Editor speedups', 'branch open', -30),
    ],
    goal: goal('Feature branches on main', -60),
    milestones: [milestone('m1', 'working', 'Remaining branches', 'two not on main yet', -30)],
    nextMilestoneId: 2,
    serves: { s1: 'm1', s2: 'm1' },
  })
}

async function asked(first: string, retry = 'NO CHANGE') {
  const last = landing()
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
