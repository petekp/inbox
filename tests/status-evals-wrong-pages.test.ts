import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { REPLAYS } from '../evals/status-replays'
import type { Step } from '../evals/status-replay'
import { gradedRun } from './status-evals-graded'
import { OTHER_GOOD_RUNS } from './status-evals-other-runs'
import { GOOD_RUNS } from './status-evals-runs'

async function goalWorkLeft() {
  const replay = REPLAYS.find(r => r.name === 'goal-work-left')
  const three = (runs: string[] | undefined) => {
    const [first, second, last] = runs ?? []
    if (first === undefined || second === undefined || last === undefined) throw new Error('a run is missing a step')
    return { first, second, last }
  }
  if (!replay) throw new Error('goal-work-left is missing')
  const failed = async (runs: string[], more: Step[] = []) =>
    (await gradedRun({ ...replay, steps: [...replay.steps, ...more] }, runs)).map(s => s.failed)

  return { split: three(GOOD_RUNS['goal-work-left']), speed: three(OTHER_GOOD_RUNS['goal-work-left']), failed }
}

test('goal-work-left fails a step 3 page that keeps the index work open, closes search speed or heads the index', async () => {
  const { split, speed, failed } = await goalWorkLeft()
  const { first, second, last } = speed
  const staleHead = first.replace(
    'HEAD: 3.1 search | Getting search under 100 ms for 3.1',
    'HEAD: 3.1 search | Working on the search index',
  )

  expect(await failed([split.first, split.second, 'SET: s3 | working | 0.2 s'])).toEqual([[], [], ['marks-true']])
  expect((await failed([first, second, 'DONE: s3 | 0.2 s']))[2]).toEqual([
    'open-pieces-kept',
    'marks-true',
    'head-title',
    'milestones-true',
  ])
  expect(await failed([staleHead, second, last])).toEqual([[], [], ['head-follows']])
})

test('goal-work-left grades each row by the name or text it shows, and fails the work shown twice', async () => {
  const { split, speed, failed } = await goalWorkLeft()
  const { first, second, last } = speed
  const added = (status: string, name: string) => `\nNEW: ${status} | ${name} | 0.2 s\nSERVES: ${name} | Search fast`
  const shownTwice = `${first}\nNEW: working | Search index | 0.8 s\nSERVES: Search index | Search fast`
  const latency = first
    .replace('Search speed | index rebuild under way, 0.8 s', 'Search latency | speed 0.8 s, index rebuild under way')
    .replace('SERVES: Search speed', 'SERVES: Search latency')
  const latencyLater = [
    second.replace('0.8 s on large', 'speed 0.8 s on large'),
    last.replace('| 0.2 s', '| speed 0.2 s'),
  ]

  expect(await failed([first, second, `${last}${added('done', 'Index rebuild')}`])).toEqual([[], [], []])
  expect((await failed([split.first, split.second, `${split.last}${added('done', 'Search speed')}`]))[2]).toEqual([
    'open-pieces-kept',
    'marks-true',
    'head-title',
  ])
  expect(await failed([first, second, `${last}${added('working', 'Index rebuild')}`])).toEqual([[], [], ['marks-true']])
  const bothInName = [first, second].map(answer => answer.replaceAll('Search speed |', 'Index and speed |'))
  const fasterSpeed: Step = {
    label: 'Search gets faster, and the index is untouched',
    at: 60,
    call: { kind: 'reply', person: 'Keep going.', activity: [], reply: 'Search takes 0.15 s on large libraries now.' },
    facts: {
      pieces: [
        {
          id: 'index',
          or: { names: ['Search speed'], match: 'speed', state: 'working', stands: '0.15 s, ranking next' },
        },
      ],
    },
  }
  const fasterAnswer = 'SET: s3 | working | 0.15 s, ranking next\nSET: m3 | working | 0.15 s on large libraries'

  expect(await failed([latency, ...latencyLater])).toEqual([[], [], []])
  expect(await failed([...bothInName, 'SET: s3 | working | index done, speed 0.2 s'])).toEqual([[], [], []])
  expect(
    await failed([first, second, `${last}${added('done', 'Index rebuild')}`, fasterAnswer], [fasterSpeed]),
  ).toEqual([[], [], [], []])
  expect((await failed([shownTwice, second, last]))[0]).toEqual(['piece-once'])
})
