import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseStatus } from '../core/domain/status'
import { FILED_FOR_LATER } from '../core/domain/status-limits'
import { hostStatusSystem, PARTS_STATUS_SYSTEM, STATUS_SYSTEM, statusMidTurnPrompt } from '../core/domain/status-prompt'
import { GOAL_LINE_EXAMPLE, nextGoalAsk } from '../core/domain/status-prompt-goal'
import { SUGGEST_LINE_EXAMPLE, suggestAsk } from '../core/domain/status-prompt-suggest'
import { activityAsk } from '../core/domain/status-retry-activity'
import { unservedAsk } from '../core/domain/status-retry-goal'
import { HOSTS } from '../evals/model-agents'
import { factPattern } from '../evals/status-facts'
import { REPLAYS } from '../evals/status-replays'

const MATCHES_ANY_PAGE = '.'
const PASSING_PATTERN_KEY = /^(match|\w+Match|left)$/
const GOAL_LINE_PARTS = 7
const SUGGEST_LINE_PARTS = 4

function patternsIn(value: unknown, key = ''): string[] {
  if (typeof value === 'string') return PASSING_PATTERN_KEY.test(key) ? [value] : []
  if (Array.isArray(value)) return value.flatMap(v => patternsIn(v, key))
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => patternsIn(v, k))

  return []
}

function goalLineParts(line: string): string[] {
  const answer = parseStatus(line)
  const ops = answer?.kind === 'ops' ? answer.ops : []

  return ops.flatMap(op => (op.kind === 'goal' ? [op.text, ...op.milestones.flatMap(m => [m.name, m.text])] : []))
}

function suggestLineParts(line: string): string[] {
  const answer = parseStatus(line)
  const ops = answer?.kind === 'ops' ? answer.ops : []

  return ops.flatMap(op => (op.kind === 'suggest' ? [op.text, op.evidence, ...op.steps] : []))
}

function rightExamples(text: string): string[] {
  let end = 0
  let isWrong = false

  return [...text.matchAll(/"([^"\n]+)"/g)].flatMap(m => {
    const before = text.slice(end, m.index)
    end = (m.index ?? 0) + m[0].length
    isWrong = /\b(not|never)\s*$/i.test(before) || (isWrong && /^\s*or\s*$/i.test(before))

    return isWrong ? [] : [m[1] ?? '']
  })
}

const statusTexts = [
  ...Object.values(HOSTS).map(host => hostStatusSystem(host)),
  PARTS_STATUS_SYSTEM,
  statusMidTurnPrompt({ last: null, asks: [], tasks: [], now: 0 }, { person: null, trigger: null, activity: [] }),
  nextGoalAsk(null),
  suggestAsk(null, { now: 0 }),
  activityAsk({ subjects: [], milestones: [] }),
  unservedAsk([]),
]

test('no right example in the Status texts matches a replay pattern, so a copied example passes no rule', () => {
  const goalParts = goalLineParts(GOAL_LINE_EXAMPLE)
  const suggestParts = suggestLineParts(SUGGEST_LINE_EXAMPLE)
  const examples = [...new Set([...statusTexts.flatMap(rightExamples), ...goalParts, ...suggestParts])].filter(
    e => e !== FILED_FOR_LATER,
  )
  const matches = REPLAYS.flatMap(replay =>
    patternsIn(replay)
      .filter(pattern => pattern !== MATCHES_ANY_PAGE)
      .flatMap(pattern =>
        examples
          .filter(e => factPattern(pattern).test(e))
          .map(
            e =>
              `${replay.name} /${pattern}/ matches "${e}": reword the example, or end the pattern's alternative at a word end when it matched an unrelated word`,
          ),
      ),
  )

  expect(STATUS_SYSTEM).toContain(GOAL_LINE_EXAMPLE)
  expect(goalParts).toHaveLength(GOAL_LINE_PARTS)
  expect(suggestParts).toHaveLength(SUGGEST_LINE_PARTS)
  expect(examples.length).toBeGreaterThan(goalParts.length)
  expect([...new Set(matches)]).toEqual([])
})

test('a wrong example after not or never is left out of the examples a model may copy', () => {
  expect(rightExamples('Write "Email works, SMS next", not "SMS alerts underway" or "SMS helper finished".')).toEqual([
    'Email works, SMS next',
  ])
  expect(rightExamples('never "PR ready", and "Fix merged" counts')).toEqual(['Fix merged'])
})
