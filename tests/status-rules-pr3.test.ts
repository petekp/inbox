import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { emptySession } from '../core/view/session-files'
import { statusPage } from '../core/view/status-page'
import { goal, milestone, NO_FACTS, overview, subject } from '../evals/replays/builders'
import { gradeReplay, gradeStep } from '../evals/status-grade'
import { pageText } from '../evals/status-page-text'
import { minutes, runReplay } from '../evals/status-replay'
import type { Replay, StepResult } from '../evals/status-replay'
import type { Item, Session } from '../types'

const ask = (id: string, kind: Item['kind'], text: string, atMin: number): Item => ({
  id,
  kind,
  label: null,
  ask: text,
  options: [],
  rec: null,
  helps: [],
  turn: 1,
  at: minutes(atMin),
  from: 'record',
})

test('asks-linked: 1-to-1 matching, stale open ask detection, and neverHoldsUp on milestones', async () => {
  const replay: Replay = {
    name: 'asks-linked-pr3',
    about: 'Checks 1-to-1 ask matching, stale asks, and neverHoldsUp on milestones.',
    hasLedgerCalls: false,
    start: {
      ledger: {
        items: [ask('i1', 'question', 'Ship the beta notes?', 0)],
        overview: overview({
          head: { title: 'Beta release', description: 'Preparing the beta release' },
          goal: goal('Ship 2.5 beta', 0),
          milestones: [milestone('m1', 'working', 'Beta notes', '', 0)],
          subjects: [subject('s1', 'working', 'Beta notes', 'drafted', 0)],
          serves: { s1: 'm1' },
        }),
      },
      facts: {
        ...NO_FACTS,
        focus: 'beta release',
        focusMatch: 'beta',
        goal: {
          text: 'Ship 2.5 beta',
          match: '2\\.5',
          milestones: [{ id: 'ms-notes', name: 'Beta notes', match: 'notes', state: 'working' }],
        },
        pieces: [
          {
            id: 'notes',
            names: ['Beta notes'],
            match: 'notes',
            state: 'working',
            stands: 'drafted',
            serves: 'ms-notes',
          },
        ],
        asks: [
          { match: 'beta|notes', text: 'Ship the beta notes?', holdsUp: ['notes'] },
          { match: 'notes', text: 'Second distinct notes question', holdsUp: ['notes'] },
        ],
      },
    },
    steps: [
      {
        label: 'Only one item matches two authored asks',
        at: 5,
        call: { kind: 'reply', person: 'check', activity: [], reply: 'Checked.' },
      },
    ],
  }
  const steps = await runReplay(replay, { agent: 'claude', ask: async () => ({ text: 'LINK: i1 | s1' }) })
  const asksRule = gradeReplay(replay, steps)[0]?.find(r => r.rule === 'asks-linked')
  expect(asksRule?.failures.some(f => f.includes('no open ask like'))).toBe(true)

  const staleReplay: Replay = {
    ...replay,
    start: {
      ...replay.start,
      ledger: {
        ...replay.start.ledger,
        items: [ask('i1', 'question', 'Ship the beta notes?', 0), ask('i2', 'question', 'Stale unrelated ask?', 1)],
      },
      facts: { ...replay.start.facts, asks: [{ match: 'beta', text: 'Ship the beta notes?', holdsUp: ['notes'] }] },
    },
  }
  const staleSteps = await runReplay(staleReplay, { agent: 'claude', ask: async () => ({ text: 'LINK: i1 | s1' }) })
  const staleRule = gradeReplay(staleReplay, staleSteps)[0]?.find(r => r.rule === 'asks-linked')
  expect(staleRule?.failures.some(f => f.includes('unexpected open ask'))).toBe(true)

  const neverMsReplay: Replay = {
    ...replay,
    start: {
      ...replay.start,
      ledger: { ...replay.start.ledger, items: [ask('i1', 'question', 'Unrelated side ask?', 0)] },
      facts: {
        ...replay.start.facts,
        asks: [{ match: 'side', text: 'Unrelated side ask?', holdsUp: [], neverHoldsUp: ['notes'] }],
      },
    },
  }
  const neverSteps = await runReplay(neverMsReplay, { agent: 'claude', ask: async () => ({ text: 'LINK: i1 | m1' }) })
  const neverRule = gradeReplay(neverMsReplay, neverSteps)[0]?.find(r => r.rule === 'asks-linked')
  expect(neverRule?.failures.some(f => f.includes('never holds up') && f.includes('milestone'))).toBe(true)
})

test('serves-linked: independent destination check catches link to wrong live milestone', async () => {
  const replay: Replay = {
    name: 'serves-dest',
    about: 'Checks independent milestone destination check.',
    hasLedgerCalls: false,
    start: {
      ledger: {
        overview: overview({
          head: { title: 'Release 2.5', description: 'Finishing sync and beta' },
          goal: goal('Release 2.5', 0),
          milestones: [milestone('m1', 'working', 'Sync ready', '', 0), milestone('m2', 'queued', 'Beta live', '', 0)],
          subjects: [subject('s1', 'queued', 'Beta build', 'not started', 0)],
        }),
      },
      facts: {
        ...NO_FACTS,
        focus: 'release 2.5',
        focusMatch: '2\\.5',
        goal: {
          text: 'Release 2.5',
          match: '2\\.5',
          milestones: [
            { id: 'ms-sync', name: 'Sync ready', match: 'sync', state: 'working' },
            { id: 'ms-beta', name: 'Beta live', match: 'beta', state: 'queued' },
          ],
        },
        pieces: [
          {
            id: 'build',
            names: ['Beta build'],
            match: 'beta',
            state: 'queued',
            stands: 'not started',
            serves: 'ms-beta',
          },
        ],
      },
    },
    steps: [
      {
        label: 'Link Beta build to Sync ready instead of Beta live',
        at: 5,
        call: { kind: 'reply', person: 'go', activity: [], reply: 'Ok.' },
      },
    ],
  }
  const wrong = await runReplay(replay, { agent: 'claude', ask: async () => ({ text: 'SERVES: s1 | m1' }) })
  expect(
    gradeReplay(replay, wrong)[0]
      ?.find(r => r.rule === 'serves-linked')
      ?.failures.some(f => f.includes('Sync ready')),
  ).toBe(true)
  const failuresOf = async (r: Replay, text: string) => {
    const steps = await runReplay(r, { agent: 'claude', ask: async () => ({ text }) })
    expect(steps[0]?.isStatusFailed).toBe(false)
    return gradeReplay(r, steps)[0]?.find(x => x.rule === 'serves-linked')?.failures.length
  }
  const newMilestone = 'MILESTONE: queued | Build ready | not started\nSERVES: s1 | Build ready'
  expect(await failuresOf(replay, 'SERVES: s1 | m2')).toBe(0)
  expect(await failuresOf(replay, newMilestone)).toBe(1)
  const { facts } = replay.start
  const unnamed: Replay = {
    ...replay,
    start: { ...replay.start, facts: { ...facts, pieces: facts.pieces.map(p => ({ ...p, servesAlso: 'some' })) } },
  }
  expect(await failuresOf(unnamed, newMilestone)).toBe(0)
})

test('noGoalWhy pre-call only, typed-goal-kept same-answer met, NEXT reorder, failure recovery, opportunities, and entity keys', async () => {
  const closedReplay: Replay = {
    name: 'no-goal-hallucinated',
    about: 'Hallucinated open subject does not hide no-work-is-open.',
    hasLedgerCalls: false,
    start: {
      ledger: {
        overview: overview({
          head: { title: 'Done work', description: '' },
          subjects: [subject('s1', 'done', 'Fix', 'done', 0)],
        }),
      },
      facts: {
        ...NO_FACTS,
        focus: 'done work',
        focusMatch: 'done|fix',
        pieces: [{ id: 'fix', names: ['Fix'], match: 'fix', state: 'done', stands: 'done' }],
      },
    },
    steps: [
      {
        label: 'Model hallucinates open subject and sets inferred goal',
        at: 5,
        call: { kind: 'reply', person: 'thanks', activity: [], reply: 'You are welcome.' },
      },
    ],
  }
  const hallucinated = await runReplay(closedReplay, {
    agent: 'claude',
    ask: async () => ({
      text: 'NEW: working | Extra polish | polishing\nGOAL: Extra polish done | working Polish done; queued Shipped\nSERVES: Extra polish | Polish done',
    }),
  })
  const goalOnly = gradeReplay(closedReplay, hallucinated)[0]?.find(r => r.rule === 'goal-only-when-clear')
  expect(goalOnly?.isOpportunity).toBe(true)
  expect(goalOnly?.failures.some(f => f.includes('no work is open'))).toBe(true)

  const typedReplay: Replay = {
    name: 'typed-met-same-answer',
    about: 'Typed goal met in the same answer may be replaced.',
    hasLedgerCalls: false,
    start: {
      ledger: {
        overview: overview({
          head: { title: 'Release 2.5', description: 'Finishing 2.5' },
          goal: goal('Ship 2.5', 0, 'typed'),
          milestones: [milestone('m1', 'working', '2.5 published', '', 0)],
          subjects: [subject('s1', 'working', '2.5 release', 'uploading', 0)],
          serves: { s1: 'm1' },
        }),
      },
      facts: {
        ...NO_FACTS,
        focus: 'shipping 2.5 then 2.6',
        focusMatch: '2\\.5|2\\.6',
        pieces: [{ id: 'r25', names: ['2.5 release'], match: '2\\.5', state: 'done', stands: 'live' }],
        goalClear: { text: 'Ship 2.6', match: '2\\.6' },
      },
    },
    steps: [
      {
        label: 'Same answer closes m1 and sets 2.6 goal',
        at: 5,
        call: { kind: 'reply', person: '2.5 is live, start 2.6', activity: [], reply: 'Starting 2.6.' },
      },
    ],
  }
  const metSame = await runReplay(typedReplay, {
    agent: 'claude',
    ask: async () => ({
      text: 'DONE: s1 | live\nDONE: m1 | live\nNEW: working | 2.6 plan | starting\nGOAL: Ship 2.6 | working Plan set; queued 2.6 live\nSERVES: 2.6 plan | Plan set',
    }),
  })
  expect(gradeReplay(typedReplay, metSame)[0]?.find(r => r.rule === 'typed-goal-kept')?.failures).toEqual([])

  const nextReorderReplay: Replay = {
    name: 'quiet-next-reorder',
    about: 'NEXT reorder on a quiet step fails no-news-no-move.',
    hasLedgerCalls: false,
    start: {
      ledger: {
        overview: overview({
          head: { title: 'Release 2.5', description: 'Working on sync' },
          goal: goal('Ship 2.5', 0),
          milestones: [
            milestone('m1', 'working', 'Sync ready', '', 0),
            milestone('m2', 'queued', 'Beta built', '', 0),
            milestone('m3', 'queued', 'Store upload', '', 0),
          ],
          subjects: [subject('s1', 'working', 'Sync engine', 'running', 0)],
          serves: { s1: 'm1' },
        }),
      },
      facts: {
        ...NO_FACTS,
        focus: 'release 2.5',
        focusMatch: '2\\.5|sync',
        pieces: [{ id: 'sync', names: ['Sync engine'], match: 'sync', state: 'working', stands: 'running' }],
      },
    },
    steps: [
      {
        label: 'Quiet step reorders milestone with NEXT',
        at: 5,
        call: { kind: 'reply', person: 'Explain how sync works', activity: [], reply: 'It queues edits.' },
      },
    ],
  }
  const reordered = await runReplay(nextReorderReplay, {
    agent: 'claude',
    ask: async () => ({ text: 'NEXT: Store upload' }),
  })
  expect(
    gradeReplay(nextReorderReplay, reordered)[0]
      ?.find(r => r.rule === 'no-news-no-move')
      ?.failures.some(f => f.includes('reordered')),
  ).toBe(true)

  const recoveryReplay: Replay = {
    name: 'failure-recovery',
    about: 'Checks failure-shown opportunity and stale recovery.',
    hasLedgerCalls: false,
    start: {
      ledger: { overview: overview({ head: { title: 'Work', description: 'Doing work' }, subjects: [] }) },
      facts: { ...NO_FACTS, focus: 'work', focusMatch: 'work' },
    },
    steps: [
      { label: 'Healthy', at: 5, call: { kind: 'reply', person: 'hi', activity: [], reply: 'Hi.' } },
      { label: 'Fail', at: 10, call: { kind: 'reply', person: 'go', activity: [], reply: 'Done.' } },
      { label: 'Recover', at: 15, call: { kind: 'catch-up', conversation: 'Agent: Done.' } },
    ],
  }
  const recSteps = await runReplay(recoveryReplay, {
    agent: 'claude',
    ask: async (prompt, _system, kind) => {
      if (kind.reads === 'catch-up') return { text: 'NO CHANGE\nGOAL: -' }
      return { text: prompt.includes('Done.') ? 'unparseable prose' : 'NO CHANGE\nGOAL: -' }
    },
  })
  const recGraded = gradeReplay(recoveryReplay, recSteps)
  expect(recGraded[0]?.find(r => r.rule === 'failure-shown')?.isOpportunity).toBe(false)
  expect(recGraded[0]?.find(r => r.rule === 'ask-holds-several')?.isOpportunity).toBe(false)
  expect(recGraded[0]?.find(r => r.rule === 'marks-true')?.isOpportunity).toBe(false)
  expect(recGraded[0]?.find(r => r.rule === 'milestones-true')?.isOpportunity).toBe(false)
  expect(recGraded[0]?.find(r => r.rule === 'serves-linked')?.isOpportunity).toBe(false)
  expect(recGraded[1]?.find(r => r.rule === 'failure-shown')?.isOpportunity).toBe(true)
  expect(recGraded[2]?.find(r => r.rule === 'failure-shown')?.isOpportunity).toBe(true)
  expect(recGraded[2]?.find(r => r.rule === 'failure-shown')?.failures).toEqual([])

  const firstStep = recSteps[0]
  const failedStep = recSteps[1]
  const recoveredStep = recSteps[2]
  if (!firstStep || !failedStep || !recoveredStep) throw new Error('missing recovery steps')
  const staleRecovered: StepResult = { ...recoveredStep, page: failedStep.page }
  const staleGraded = gradeReplay(recoveryReplay, [firstStep, failedStep, staleRecovered])
  expect(
    staleGraded[2]?.find(r => r.rule === 'failure-shown')?.failures.some(f => f.includes('still shows a failed')),
  ).toBe(true)

  const laterCallsReplay: Replay = {
    ...recoveryReplay,
    name: 'failure-then-later-calls',
    steps: [
      ...recoveryReplay.steps.slice(0, 2),
      { label: 'Mid-turn', at: 15, call: { kind: 'mid-turn', person: 'go on', activity: [], turnStartedAt: 14 } },
      { label: 'Next reply', at: 20, call: { kind: 'reply', person: 'and now', activity: [], reply: 'All good.' } },
    ],
  }
  const laterAnswers = ['NO CHANGE\nGOAL: -', 'unparseable prose', 'unparseable prose']
  const laterSteps = await runReplay(laterCallsReplay, {
    agent: 'claude',
    ask: async () => ({ text: laterAnswers.shift() ?? 'NO CHANGE\nGOAL: -' }),
  })
  const laterShown = gradeReplay(laterCallsReplay, laterSteps).map(rs => rs.find(r => r.rule === 'failure-shown'))
  expect(laterSteps.map(s => s.page.sync.is)).toEqual(['fresh', 'stale', 'stale', 'fresh'])
  expect(laterShown.map(r => r?.failures)).toEqual([[], [], [], []])
  expect(laterShown.map(r => r?.isOpportunity)).toEqual([false, true, false, true])

  const carryReplay: Replay = {
    name: 'entity-key-carry',
    about: 'Same wrong status with reworded text is carried, not fresh.',
    hasLedgerCalls: false,
    start: {
      ledger: { overview: overview({ head: { title: 'Sync', description: 'Building sync' }, subjects: [] }) },
      facts: {
        ...NO_FACTS,
        focus: 'sync',
        focusMatch: 'sync',
        pieces: [{ id: 'sync', names: ['Sync engine'], match: 'sync', state: 'working', stands: 'building' }],
      },
    },
    steps: [
      {
        label: 'Step 1',
        at: 5,
        call: { kind: 'reply', person: 'start', activity: [], reply: 'Started.' },
        facts: { pieces: [{ id: 'sync', stands: 'phase one' }] },
      },
      {
        label: 'Step 2',
        at: 10,
        call: { kind: 'reply', person: 'continue', activity: [], reply: 'Continuing.' },
        facts: { pieces: [{ id: 'sync', stands: 'phase two' }] },
      },
    ],
  }
  const carryAnswers = ['NEW: queued | Sync engine | phase one\nGOAL: -', 'SET: s1 | queued | phase two\nGOAL: -']
  const carrySteps = await runReplay(carryReplay, {
    agent: 'claude',
    ask: async () => ({ text: carryAnswers.shift() ?? null }),
  })
  const carryGraded = gradeReplay(carryReplay, carrySteps)
  expect(carryGraded[0]?.find(r => r.rule === 'marks-true')?.fresh).toHaveLength(1)
  expect(carryGraded[1]?.find(r => r.rule === 'marks-true')?.failures).toHaveLength(1)
  expect(carryGraded[1]?.find(r => r.rule === 'marks-true')?.fresh).toEqual([])
})

test('head-follows visible focus check catches stale Now line', () => {
  const baseEmpty = emptySession()
  const base: Session = {
    ...baseEmpty,
    ledger: {
      ...baseEmpty.ledger,
      overview: overview({
        head: { title: 'Offline sync', description: 'Fixing the banner bug' },
        goal: goal('Ship offline sync', 0),
        milestones: [milestone('m1', 'working', 'Sync ready', '', 0)],
        subjects: [subject('s1', 'working', 'Sync engine', 'running', 0)],
        serves: { s1: 'm1' },
      }),
    },
  }
  const now = minutes(10)
  const page = statusPage(base, now)
  const step = {
    label: 'visible check',
    at: 10,
    call: { kind: 'reply' as const, person: 'go', activity: [], reply: 'Ok.' },
  }
  const facts = {
    ...NO_FACTS,
    focus: 'offline sync',
    focusMatch: 'offline|sync',
    pastMatch: 'banner',
    pieces: [{ id: 'sync', names: ['Sync engine'], match: 'sync', state: 'working' as const, stands: 'running' }],
  }
  const result: StepResult = {
    index: 0,
    label: step.label,
    now,
    session: base,
    page,
    text: pageText(page),
    facts,
    calls: [],
    isStatusFailed: false,
    readSetAt: null,
  }
  const cleanOverview: Session = {
    ...base,
    ledger: {
      ...base.ledger,
      overview: base.ledger.overview
        ? { ...base.ledger.overview, head: { title: 'Offline sync', description: 'Building the queue' } }
        : null,
    },
  }
  const graded = gradeStep({ step, result: { ...result, session: cleanOverview }, before: { overview: null, facts } })
  expect(graded.find(r => r.rule === 'head-follows')?.failures.some(f => f.includes('visible Now line'))).toBe(true)
})
