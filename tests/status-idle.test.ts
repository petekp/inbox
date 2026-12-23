import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { askStatus, parseStatus } from '../core/domain/status'
import { delegatesRan, delegatesStarted } from '../core/domain/children'
import { withChild } from '../core/domain/status-children'
import { statusPrompt } from '../core/domain/status-prompt'
import { statusRetry } from '../core/domain/status-retry'
import { upgradeStatus } from '../core/domain/status-upgrade'
import type { SessionStatus } from '../types'
import { after, askItem, MIN, page, shape } from './status-helpers'

const DAY = 24 * 60 * MIN
const EXCHANGE = {
  person: 'Go on',
  trigger: null,
  activity: [],
  reply: 'Done.',
  turn: 3,
  press: null,
  screen: '',
  tasks: [],
}
const WORK = [
  'NEW: working | Offline sync | queue built',
  'NEW: working | Sign-in fix | waits on a test login',
  'NEW: working | Docs page | half written',
  'NEW: queued | Dark mode | not started',
  'NEW: working | CSV import | parser works',
  'NEW: waits-on-other | Font license | waits on the vendor',
].join('\n')

const ASKS = new Set(['i1'])

function stalled(): SessionStatus {
  const withDelegate = withChild(
    after(null, WORK, 0),
    { ref: 't1', kind: 'subagent', name: 'docs writer', startedAt: 20, endedAt: null, lastActivityAt: 20 },
    20,
  )
  const docsLinked = after(withDelegate, 'LINK: c1 | s3', 30)
  const importMoved = after(docsLinked, 'SET: s5 | working | parser and preview work', 3 * DAY - 2 * 60 * MIN)

  return after(importMoved, 'LINK: i1 | s2', 3 * DAY - 60 * MIN, ASKS)
}

test('the call reads, as idle, only the subjects working or waiting with no change for a day that no ask or running child holds', () => {
  const prompt = statusPrompt({ last: stalled(), asks: [askItem('i1')], tasks: [], now: 3 * DAY }, EXCHANGE)

  expect(prompt).toContain('<idle>\ns1 | working | Offline sync | 3d\ns6 | waits-on-other | Font license | 3d\n</idle>')
})

test('the call reads no idle block while every working subject changed within a day', () => {
  const prompt = statusPrompt({ last: stalled(), asks: [askItem('i1')], tasks: [], now: 2 * 60 * MIN }, EXCHANGE)

  expect(prompt).not.toContain('<idle>')
})

test('an idle subject set working again with the same words shows working, not idle', () => {
  const resumed = after(stalled(), 'SET: s1 | working | queue built', 3 * DAY, ASKS)
  const sync = (o: SessionStatus) => shape(page(o, 3 * DAY + MIN).rows).find(r => r.includes('Offline sync'))

  expect(sync(stalled())).toContain('idle 3d')
  expect(sync(resumed)).not.toContain('idle')
  expect(after(stalled(), 'SET: s5 | working | parser and preview work', 3 * DAY, ASKS).subjects[4]?.changedAt).toBe(
    3 * DAY - 2 * 60 * MIN,
  )
})

test('an answer with no line for an idle subject is asked once more for those subjects, and only their lines of the second answer are added', async () => {
  const input = { last: stalled(), asks: [askItem('i1')], tasks: [], now: 3 * DAY }
  const prompts: string[] = []
  const answers = [
    'DONE: Font license | license signed\nGOAL: -',
    'DONE: s1 | queue works offline\nNEW: working | Search | started',
  ]
  const { answer } = await askStatus(
    async retry => {
      prompts.push(retry ?? 'prompt')
      return { text: answers.shift() ?? null }
    },
    statusRetry(input, 'prompt', 'reply'),
  )

  expect(prompts).toHaveLength(2)
  expect(prompts[1]).toContain('no line for these subjects in <idle>: s1 Offline sync.')
  expect(answer).toEqual({
    kind: 'ops',
    ops: [
      { kind: 'done', ref: 'Font license', text: 'license signed' },
      { kind: 'no-goal' },
      { kind: 'done', ref: 's1', text: 'queue works offline' },
    ],
  })
  expect(
    statusRetry(input, 'prompt', 'reply')({ kind: 'ops', ops: answer?.kind === 'ops' ? answer.ops : [] }, ''),
  ).toBeNull()
})

test('a waiting subject kept with the same words leaves the idle block for a day, and its idle time still counts from its last change', () => {
  const kept = upgradeStatus(
    JSON.parse(
      JSON.stringify(
        after(
          stalled(),
          'SET: s1 | working | queue built\nSET: s6 | waits-on-other | waits on the vendor',
          3 * DAY,
          ASKS,
        ),
      ),
    ),
  )
  const input = (now: number) => ({ last: kept, asks: [askItem('i1')], tasks: [], now })
  const suggestOnly = parseStatus('GOAL: -')

  expect(statusPrompt(input(3 * DAY + 60 * MIN), EXCHANGE)).not.toContain('<idle>')
  expect(suggestOnly && statusRetry(input(3 * DAY + 60 * MIN), 'prompt', 'reply')(suggestOnly, 'GOAL: -')).toBeNull()
  expect(statusPrompt(input(4 * DAY + MIN), EXCHANGE)).toContain('s6 | waits-on-other | Font license | 4d\n</idle>')
})

test('a line counts for an idle subject only when it applies to that subject', () => {
  const finishedChild = {
    ref: 't2',
    kind: 'subagent' as const,
    name: 'icon export',
    startedAt: 30,
    endedAt: 40,
    lastActivityAt: 40,
  }
  const input = {
    last: withChild(stalled(), finishedChild, 3 * DAY),
    asks: [askItem('i1')],
    tasks: [],
    now: 3 * DAY,
  }
  const unanswered = (text: string) => {
    const answer = parseStatus(`${text}\nSET: s1 | working | queue built\nGOAL: -`)
    const retry = answer && statusRetry(input, 'prompt', 'reply')(answer, text)
    return retry?.prompt.split('\n').find(l => l.startsWith('Your answer has no line')) ?? null
  }

  expect(unanswered('WAS: s6 | was waiting on the old vendor')).toBeNull()
  expect(unanswered('LINK: i1 | s6')).toBeNull()
  expect(unanswered('LINK: i9 | s6')).toContain('s6 Font license')
  expect(unanswered('LINK: c1 | s6')).toBeNull()
  expect(unanswered('LINK: c2 | s6')).toContain('s6 Font license')
  expect(unanswered('SET: S6 | waits-on-other | waits on the vendor')).toContain('s6 Font license')
})

test('of two open subjects with one name, a line naming them answers only the first, as it applies only to that one', () => {
  const last = stalled()
  const twin = {
    ...last,
    subjects: last.subjects.map(s => (s.id === 's4' ? { ...s, name: 'Offline sync', status: 'working' as const } : s)),
  }
  const input = { last: twin, asks: [askItem('i1')], tasks: [], now: 3 * DAY }
  const text = 'DONE: Offline sync | queue works\nSET: s6 | waits-on-other | waits on the vendor\nGOAL: -'
  const answer = parseStatus(text)
  const retry = answer && statusRetry(input, 'prompt', 'reply')(answer, text)

  expect(retry?.prompt).toContain('no line for these subjects in <idle>: s4 Offline sync.')
})

test('a working subject whose last delegate finished, or ended with a wait on it, since the last call is asked for once more when the answer has no line for it', () => {
  const delegate = (o: SessionStatus, ref: string, endedAt: number | null) =>
    withChild(
      o,
      {
        ref,
        kind: 'delegate',
        name: `build ${ref}`,
        startedAt: 20,
        endedAt,
        lastActivityAt: 20,
        delegateState: endedAt === null ? 'working' : 'finished',
      },
      20,
    )
  const work = after(null, 'NEW: working | Export | parser built\nNEW: waits-on-other | Sync | needs the engine', 10)
  const ran = after(delegate(delegate(work, 'a', 50), 'b', 60), 'LINK: c1 | s1\nLINK: c2 | s1', 30)
  const asked = (
    o: SessionStatus,
    text = 'NO CHANGE\nGOAL: -',
    asks: Parameters<typeof statusRetry>[0]['asks'] = [],
  ) => {
    const answer = parseStatus(text)
    if (!answer) throw new Error('the answer has no line')

    return statusRetry({ last: o, asks, tasks: [], now: 100 }, 'prompt', 'reply')(answer, text)?.prompt ?? null
  }

  expect(asked({ ...ran, lastCallReadAt: 40 })).toContain('s1 Export, since c1 build a finished')
  expect(asked({ ...ran, lastCallReadAt: 40 }, 'SET: s1 | working | checks left\nGOAL: -')).toBeNull()
  expect(asked({ ...ran, lastCallReadAt: 70 })).toBeNull()
  const waitedOn = delegatesRan(
    after(delegatesStarted(work, 'herdr agent start docs', 20), 'LINK: c1 | s1', 30),
    'herdr agent wait docs --until idle',
    50,
  )
  if (!waitedOn) throw new Error('the wait left no Status')
  expect(asked({ ...waitedOn, lastCallReadAt: 40 })).toContain('s1 Export, since c1 docs stopped running')
  const waitAgain = 'herdr agent wait docs --until idle'
  const waitedOnAgain = delegatesRan(delegatesStarted(waitedOn, waitAgain, 80), waitAgain, 90)
  if (!waitedOnAgain) throw new Error('the second wait left no Status')
  expect(asked({ ...waitedOnAgain, lastCallReadAt: 70 })).toBeNull()
  const workedAgain = delegatesRan(delegatesStarted(waitedOn, 'herdr agent prompt docs "go on"', 80), waitAgain, 90)
  if (!workedAgain) throw new Error('the new run left no Status')
  expect(asked({ ...workedAgain, lastCallReadAt: 70 })).toContain('s1 Export, since c1 docs stopped running')
  expect(asked(delegate({ ...ran, lastCallReadAt: 40 }, 'b', null))).toBeNull()
  expect(asked({ ...ran, lastCallReadAt: 40, askSubjects: { i1: ['s1'] } }, undefined, [askItem('i1')])).toBeNull()
  expect(asked({ ...after(ran, 'LINK: c1 | s2\nLINK: c2 | s2', 80), lastCallReadAt: 40 })).toBeNull()
})
