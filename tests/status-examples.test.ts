import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseStatus } from '../core/domain/status'
import { FILED_FOR_LATER } from '../core/domain/status-limits'
import { hostStatusSystem, PARTS_STATUS_SYSTEM, STATUS_SYSTEM, statusMidTurnPrompt } from '../core/domain/status-prompt'
import { GOAL_LINE_EXAMPLE, nextGoalAsk } from '../core/domain/status-prompt-goal'
import { activityAsk } from '../core/domain/status-retry-activity'
import { unservedAsk } from '../core/domain/status-retry-goal'
import { HOSTS } from '../evals/model-agents'
import { factPattern } from '../evals/status-facts'
import { REPLAYS } from '../evals/status-replays'

const MATCHES_ANY_PAGE = '.'

function patternsIn(value: unknown, key = ''): string[] {
  if (typeof value === 'string') return /match$/i.test(key) ? [value] : []
  if (Array.isArray(value)) return value.flatMap(v => patternsIn(v, key))
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => patternsIn(v, k))

  return []
}

function goalLineParts(line: string): string[] {
  const answer = parseStatus(line)
  const ops = answer?.kind === 'ops' ? answer.ops : []

  return ops.flatMap(op => (op.kind === 'goal' ? [op.text, ...op.milestones.flatMap(m => [m.name, m.text])] : []))
}

const quoted = (text: string) => [...text.matchAll(/"([^"\n]+)"/g)].map(m => m[1] ?? '')

const statusTexts = [
  ...Object.values(HOSTS).map(host => hostStatusSystem(host)),
  PARTS_STATUS_SYSTEM,
  statusMidTurnPrompt({ last: null, asks: [], tasks: [], now: 0 }, { person: null, trigger: null, activity: [] }),
  nextGoalAsk(null),
  activityAsk({ subjects: [], milestones: [] }),
  unservedAsk([]),
]

test('no example in the Status texts matches a replay pattern, so a copied example passes no rule', () => {
  const goalParts = goalLineParts(GOAL_LINE_EXAMPLE)
  const examples = [...new Set([...statusTexts.flatMap(quoted), ...goalParts])].filter(e => e !== FILED_FOR_LATER)
  const matches = REPLAYS.flatMap(replay =>
    patternsIn(replay)
      .filter(pattern => pattern !== MATCHES_ANY_PAGE)
      .flatMap(pattern =>
        examples.filter(e => factPattern(pattern).test(e)).map(e => `${replay.name} /${pattern}/ matches: ${e}`),
      ),
  )

  expect(STATUS_SYSTEM).toContain(GOAL_LINE_EXAMPLE)
  expect(goalParts.length).toBeGreaterThan(1)
  expect(examples.length).toBeGreaterThan(goalParts.length)
  expect([...new Set(matches)]).toEqual([])
})
