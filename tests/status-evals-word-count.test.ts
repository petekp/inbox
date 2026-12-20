import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { wordCount } from '../core/domain/status-limits'
import { REPLAYS } from '../evals/status-replays'
import { gradedRun } from './status-evals-graded'
import { GOOD_RUNS } from './status-evals-runs'

test('a number and the unit after it count as one word', () => {
  const names = ['Search under 100 ms', 'Under 2 GB,', '<100 ms search', 'Version 1.4.2', '3.1 shipped', 'Ship 2 apps']

  expect(names.map(wordCount)).toEqual([3, 2, 2, 2, 2, 3])
})

test('long-turn step 3 takes "Search under 100 ms" as a name, and fails a goal that leaves out the target or its direction', async () => {
  const replay = REPLAYS.find(r => r.name === 'long-turn')
  const [first, second, last] = GOOD_RUNS['long-turn'] ?? []
  if (!replay || first === undefined || second === undefined || last === undefined)
    throw new Error('long-turn or its run is missing')
  const failedAt3 = async (answer: string) => (await gradedRun(replay, [first, second, answer]))[2]?.failed
  const withoutTarget = last
    .replace('GOAL: Search under 100 ms in 3.1', 'GOAL: Fast search in 3.1')
    .replaceAll('Under 100 ms', 'Search meets target')
  const withoutDirection = last
    .replace('GOAL: Search under 100 ms in 3.1', 'GOAL: Search at 100 ms in 3.1')
    .replaceAll('Under 100 ms', 'Search at 100 ms')

  expect(await failedAt3(last.replaceAll('Under 100 ms', 'Search under 100 ms'))).toEqual([])
  expect(await failedAt3(last.replaceAll('Under 100 ms', 'Search under 100 ms soon'))).toEqual(['short-names'])
  expect(await failedAt3(last.replace('HEAD: Note search', 'HEAD: Search under 100 ms'))).toEqual([])
  expect(await failedAt3(last.replace('HEAD: Note search', 'HEAD: Getting search under 100 ms'))).toEqual([
    'head-title',
  ])
  expect(await failedAt3(withoutTarget)).toEqual(['goal-when-clear'])
  expect(await failedAt3(withoutDirection)).toEqual(['goal-when-clear'])
})
