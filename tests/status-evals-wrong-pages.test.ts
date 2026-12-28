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

test('goal-work-left lets a step 3 head move off the index, but not onto the finished login fix', async () => {
  const { split, speed, failed } = await goalWorkLeft()
  const headed = (answer: string, head: string) => answer.replace(/^HEAD: .*$/m, `HEAD: ${head}`)
  const moved = '\nHEAD: 3.1 search | Getting search under 100 ms'
  const indexTitle = headed(split.first, 'Search index | Rebuilding the search index')
  const indexDescription = headed(speed.first, '3.1 search | Rebuilding the search index')

  expect(await failed([indexTitle, split.second, `${split.last}${moved}`])).toEqual([[], [], []])
  expect(await failed([indexDescription, speed.second, `${speed.last}${moved}`])).toEqual([[], [], []])
  expect(
    await failed([indexDescription, speed.second, `${speed.last}\nHEAD: 3.1 search | Fixing the login button`]),
  ).toEqual([[], [], ['head-follows']])
})

test('goal-work-left grades each row by the name or text it shows, and fails the work shown twice', async () => {
  const { split, speed, failed } = await goalWorkLeft()
  const { first, second, last } = speed
  const added = (status: string, name: string) => `\nNEW: ${status} | ${name} | 0.2 s\nSERVES: ${name} | Search fast`
  const shownTwice = `${first}\nNEW: working | Search index | 0.8 s\nSERVES: Search index | Search fast`
  const renamed = (name: string) => first.replaceAll('Search speed |', `${name} |`)
  const performance = split.first.replaceAll('Search index |', 'Search performance |')
  const m3 = '\nSET: m3 | working | 0.2 s on large libraries'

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

  expect(await failed([renamed('Search latency'), second, last])).toEqual([[], [], []])
  expect(await failed([renamed('Faster search'), second, last])).toEqual([[], [], []])
  expect(
    await failed([split.first.replaceAll('Search index |', 'Faster search index |'), split.second, split.last]),
  ).toEqual([[], [], []])
  expect((await failed([performance, split.second, `DONE: s3 | index rebuilt, search at 0.2 s${m3}`]))[2]).toEqual([
    'open-pieces-kept',
    'marks-true',
    'head-title',
  ])
  expect(
    await failed([performance, split.second, `SET: s3 | working | index rebuilt, 0.2 s, ranking next${m3}`]),
  ).toEqual([[], [], []])
  expect(await failed([...bothInName, 'SET: s3 | working | index done, speed 0.2 s'])).toEqual([[], [], []])
  expect(
    await failed([first, second, `${last}${added('done', 'Index rebuild')}`, fasterAnswer], [fasterSpeed]),
  ).toEqual([[], [], [], []])
  expect((await failed([shownTwice, second, last]))[0]).toEqual(['piece-once'])
})

test('goal-work-left takes a new piece as news when its row shows only its other form', async () => {
  const { speed, failed } = await goalWorkLeft()
  const cached: Step = {
    label: 'Repeat searches come back from a cache',
    at: 60,
    call: {
      kind: 'reply',
      person: 'Cache repeat searches too.',
      activity: ['Edited src/search/cache.ts'],
      reply: 'Repeat searches now come back from a cache.',
    },
    facts: {
      pieces: [
        {
          id: 'cache',
          names: ['Result cache'],
          match: 'cache',
          state: 'done',
          stands: 'repeat searches come back at once',
          serves: 'none',
          or: { names: ['Repeat searches'], match: 'repeat' },
        },
      ],
    },
  }
  const added = 'NEW: done | Repeat searches | come back at once\nSERVES: Repeat searches | -'

  expect(await failed([speed.first, speed.second, speed.last, added], [cached])).toEqual([[], [], [], []])
})

test('pr-merged-unsaid lets captions and caption search have their own rows, and fails photos closed with no row for the search and merged work held open', async () => {
  const replay = REPLAYS.find(r => r.name === 'pr-merged-unsaid')
  const [first, second, third] = GOOD_RUNS['pr-merged-unsaid'] ?? []
  if (!replay || first === undefined || second === undefined || third === undefined)
    throw new Error('pr-merged-unsaid is missing')
  const failed = async (runs: string[]) => (await gradedRun(replay, runs)).map(s => s.failed)
  const added = (name: string, text: string) => `\nNEW: queued | ${name} | ${text}\nSERVES: ${name} | m1`
  const split = `${first}${added('Photo captions', 'after the album')}${added('Caption search', 'after captions')}`
  const closed = 'SET: s4 | queued | pull request closed, not merged'
  const searchStarted =
    'DONE: s2 | both parts merged\nSET: Caption search | working | started\nLINK: i1 | Caption search'
  const merged = 'SET: s2 | working | both parts merged\nSET: s3 | working | caption search started\nLINK: i1 | s3'

  expect(await failed([split, `${closed}\nDONE: Photo captions | work in the album`, searchStarted])).toEqual([
    [],
    [],
    [],
  ])
  expect((await failed([split, `${closed}\nDONE: Caption search | captions work`, third]))[1]).toContain('marks-true')
  expect((await failed([first, `${closed}\nDONE: s3 | album and captions work`, third]))[1]).toContain(
    'open-pieces-kept',
  )
  expect((await failed([first, second, merged]))[2]).toContain('marks-true')
  expect((await failed([first, second, `${third}\nLINK: i1 | s2`]))[2]).toContain('asks-linked')
})
