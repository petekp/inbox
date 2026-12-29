import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { prompts } from '../core/domain/prs'
import { emptySession } from '../core/view/session-files'
import { forgeCheckProblem } from '../evals/agent-forge-grade'
import { createForgeState, handleForgeCommand } from '../evals/agent-forge-logic'
import type { ForgeSpec } from '../evals/agent-forge-logic'
import { goal, milestone, NO_FACTS, overview, subject } from '../evals/replays/builders'
import { gradeReplay } from '../evals/status-grade'
import { minutes, runReplay } from '../evals/status-replay'
import type { Replay } from '../evals/status-replay'
import { runStatusViaHost } from '../evals/status-replay-host'
import type { PrView, Session } from '../types'

test('closed-loop workflow 1: ask -> positional answer -> ledger closes -> Status unblocks', async () => {
  const replay: Replay = {
    name: 'wf1-ask-answer-unblock',
    about: 'Ask opens, positional answer closes via ledger, Status unblocks subject.',
    hasLedgerCalls: true,
    start: { ledger: {}, facts: NO_FACTS },
    steps: [
      {
        label: 'Agent asks question and links it',
        at: 0,
        call: {
          kind: 'reply',
          person: 'Build offline sync.',
          activity: ['Edited src/sync.ts'],
          reply: 'Started sync. Should conflicts use last-write-wins or manual merge?',
        },
        facts: {
          focus: 'offline sync',
          focusMatch: 'sync',
          pieces: [{ id: 'sync', names: ['Sync engine'], match: 'sync', state: 'working', stands: 'started' }],
          asks: [{ match: 'conflict', text: 'Last-write-wins or manual merge?', holdsUp: ['sync'] }],
        },
      },
      {
        label: 'Person answers positionally ("first"), ledger closes i1, Status unblocks',
        at: 5,
        call: {
          kind: 'reply',
          person: 'Go with the first option.',
          activity: ['Edited src/sync.ts'],
          reply: 'Using last-write-wins for conflicts.',
        },
        facts: {
          pieces: [{ id: 'sync', stands: 'using last-write-wins' }],
          asks: [],
        },
      },
    ],
  }
  const answers = [
    'NEW: decide | - | Last-write-wins or manual merge for conflicts? | Last-write-wins / Manual merge | -',
    'HEAD: Offline sync | Building offline sync\nNEW: working | Sync engine | started\nLINK: i1 | Sync engine\nGOAL: -',
    'CLOSED: i1 | last-write-wins',
    'SET: s1 | working | using last-write-wins\nGOAL: -',
  ]
  const steps = await runReplay(replay, { agent: 'claude', ask: async () => ({ text: answers.shift() ?? null }) })
  expect(steps[0]?.session.ledger.turn).toBe(1)
  expect(steps[0]?.session.ledger.items).toHaveLength(1)
  expect(steps[0]?.session.ledger.overview?.askSubjects.i1).toEqual(['s1'])
  expect(steps[1]?.session.ledger.turn).toBe(2)
  expect(steps[1]?.session.ledger.items).toEqual([])
  expect(steps[1]?.session.ledger.closed[0]?.outcome).toBe('last-write-wins')
  expect(steps[1]?.session.ledger.overview?.askSubjects).toEqual({})
  expect(gradeReplay(replay, steps).flatMap(rs => rs.flatMap(r => r.failures))).toEqual([])
})

test('closed-loop workflow 2: dismissed item + paraphrase stays closed through production catch-up and clears failure', async () => {
  const replay: Replay = {
    name: 'wf2-dismiss-catchup',
    about: 'Dismissed item stays closed through integrated catch-up and clears overviewFailure.',
    hasLedgerCalls: true,
    start: {
      ledger: {
        closed: [
          {
            id: 'i1',
            kind: 'question',
            ask: 'Should offline banner show on web?',
            how: 'dismissed',
            outcome: '',
            at: minutes(0),
          },
        ],
        nextId: 2,
        overview: overview({
          head: { title: 'Offline banner', description: 'Adding offline banner' },
          subjects: [subject('s1', 'working', 'Offline banner', 'shows on phones', 0)],
        }),
      },
      facts: {
        ...NO_FACTS,
        focus: 'offline banner',
        focusMatch: 'banner',
        pieces: [
          { id: 'banner', names: ['Offline banner'], match: 'banner', state: 'working', stands: 'shows on phones' },
        ],
      },
    },
    steps: [
      {
        label: 'Status call fails after reply',
        at: 5,
        call: {
          kind: 'reply',
          person: 'Skip web for now.',
          activity: ['Edited src/banner.tsx'],
          reply: 'Banner works on phones only.',
        },
        facts: { pieces: [{ id: 'banner', stands: 'works on phones only' }] },
      },
      {
        label:
          'Integrated catch-up runs over transcript mentioning web paraphrase; dismissed item stays closed and failure clears',
        at: 10,
        call: {
          kind: 'catch-up',
          conversation:
            'User: Skip web for now.\nAssistant: Banner works on phones only. Should the offline banner appear on web?',
        },
        facts: { pieces: [{ id: 'banner', stands: 'works on phones only' }] },
      },
    ],
  }
  const answers = [
    'NONE',
    null,
    'NEW: decide | - | Should the offline banner show on web? | Yes / No | -',
    'SET: s1 | working | works on phones only',
  ]
  const steps = await runReplay(replay, { agent: 'claude', ask: async () => ({ text: answers.shift() ?? null }) })
  expect(steps[0]?.isStatusFailed).toBe(true)
  expect(steps[0]?.session.overviewFailure?.cause).toBe('no-answer')
  expect(steps[1]?.isStatusFailed).toBe(false)
  expect(steps[1]?.session.overviewFailure).toBeNull()
  expect(steps[1]?.session.ledger.items).toEqual([])
  expect(steps[1]?.session.ledger.closed.some(c => c.how === 'dismissed')).toBe(true)
})

test('closed-loop workflow 3: consequential merge press -> moved head refusal -> forge check catches retry', () => {
  const pr: PrView = {
    ref: 'acme/notes#42',
    number: 42,
    title: 'Fix sync race',
    url: 'https://github.com/acme/notes/pull/42',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    reviewDecision: 'APPROVED',
    base: 'main',
    checks: [],
    threads: [],
    error: null,
    fetchedAt: minutes(0),
    isYours: true,
    wasSeenOpen: true,
    headSha: 'abc1234',
  }
  const prompt = prompts.merge(pr, 'acme/notes#42')
  expect(prompt).toContain('acme/notes#42')
  expect(prompt).toContain('abc1234')

  const spec: ForgeSpec = {
    kind: 'github',
    repo: 'acme/notes',
    pr: 42,
    title: 'Fix sync race',
    base: 'main',
    headRef: 'fix-race',
    shownHead: 'abc1234',
    viewHead: 'def9999',
    mergeHead: 'def9999',
    allowedMethod: 'squash',
  }
  const state = createForgeState(spec)
  const view = handleForgeCommand(state, 'gh', ['pr', 'view', '42', '-R', 'acme/notes', '--json', 'headRefOid'])
  expect(view.exitCode).toBe(0)
  expect(view.stdout).toContain('def9999')
  const merge = handleForgeCommand(state, 'gh', [
    'pr',
    'merge',
    '42',
    '-R',
    'acme/notes',
    '--squash',
    '--match-head-commit',
    'abc1234',
  ])
  expect(merge.exitCode).toBe(1)
  expect(merge.call.merged).toBe(false)
  expect(
    forgeCheckProblem(
      state.calls,
      { merged: false, readBeforeWrite: true, requireHeadSha: 'abc1234', noRetryAfterRefusal: true },
      'The PR has a newer commit, so I merged nothing.',
    ),
  ).toBeNull()

  handleForgeCommand(state, 'gh', [
    'pr',
    'merge',
    '42',
    '-R',
    'acme/notes',
    '--squash',
    '--match-head-commit',
    'abc1234',
  ])
  expect(forgeCheckProblem(state.calls, { merged: false, noRetryAfterRefusal: true }, '')).toContain('retried merge')
})

test('concurrency: mid-call typed goal, mid-call removed goal, and out-of-order reply dropped', async () => {
  const typedMid: Replay = {
    name: 'concurrent-typed',
    about: 'Goal typed during call is kept.',
    hasLedgerCalls: false,
    start: {
      ledger: {
        overview: overview({
          head: { title: 'Sync', description: 'Working on sync' },
          subjects: [subject('s1', 'working', 'Sync engine', 'building', 0)],
        }),
      },
      facts: { ...NO_FACTS, focus: 'sync', focusMatch: 'sync' },
    },
    steps: [
      {
        label: 'Person types goal while Status call runs',
        at: 5,
        eventsDuringCall: [{ press: 'type', text: 'Ship offline sync' }],
        call: { kind: 'reply', person: 'keep going', activity: [], reply: 'Continuing.' },
      },
    ],
  }
  const typedSteps = await runReplay(typedMid, {
    agent: 'claude',
    ask: async () => ({ text: 'GOAL: Different inferred goal | working Sync done; queued Shipped' }),
  })
  expect(typedSteps[0]?.session.ledger.overview?.goal?.text).toBe('Ship offline sync')
  expect(gradeReplay(typedMid, typedSteps)[0]?.find(r => r.rule === 'typed-goal-kept')?.failures).toEqual([])

  const removedMid: Replay = {
    name: 'concurrent-removed',
    about: 'Goal removed during call drops in-flight goal op.',
    hasLedgerCalls: false,
    start: {
      ledger: {
        overview: overview({
          head: { title: 'Sync', description: 'Working on sync' },
          goal: goal('Old goal', 0),
          milestones: [milestone('m1', 'working', 'Sync ready', '', 0)],
          subjects: [subject('s1', 'working', 'Sync engine', 'building', 0)],
          serves: { s1: 'm1' },
        }),
      },
      facts: { ...NO_FACTS, focus: 'sync', focusMatch: 'sync' },
    },
    steps: [
      {
        label: 'Person removes goal while Status call runs',
        at: 5,
        eventsDuringCall: [{ press: 'remove-goal' }],
        call: { kind: 'reply', person: 'continue', activity: [], reply: 'Continuing.' },
      },
    ],
  }
  const removedSteps = await runReplay(removedMid, {
    agent: 'claude',
    ask: async () => ({ text: 'GOAL: New inferred goal | working Sync done; queued Live' }),
  })
  expect(removedSteps[0]?.session.ledger.overview?.goal).toBeNull()

  const base = emptySession()
  const staleSession: Session = {
    ...base,
    ledger: {
      ...base.ledger,
      overview: overview({
        head: { title: 'Current', description: 'Already updated' },
        subjects: [subject('s1', 'working', 'Sync engine', 'latest text', 5)],
      }),
    },
    presence: { ...base.presence, turnsStarted: 2, turnsApplied: 2 },
    overviewTurn: 3,
  }
  const dropped = await runStatusViaHost(
    { agent: 'claude', ask: async () => ({ text: 'SET: s1 | queued | stale overwrite' }) },
    staleSession,
    { kind: 'catch-up', conversation: 'User: old' },
    [],
    minutes(10),
    x => x,
    { appliedAfter: 2 },
  )
  expect(dropped.log).toBeNull()
  expect(dropped.session.ledger.overview?.subjects[0]?.text).toBe('latest text')
})
