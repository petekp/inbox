import { parseArgs } from 'node:util'

import { runCount } from './harness'
import { selectNamed } from './selection'
import { selectAgents } from './model-agents'
import type { Replay } from './status-replay'
import { REPLAYS } from './status-replays'

export function statusSelection(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      agent: { type: 'string' },
      runs: { type: 'string' },
      replay: { type: 'string', multiple: true },
      judge: { type: 'boolean', default: false },
      'judge-pages': { type: 'string' },
      'judge-set': { type: 'string' },
      case: { type: 'string', multiple: true },
      'judge-saved': { type: 'string' },
      unjudged: { type: 'boolean', default: false },
      without: { type: 'string' },
      out: { type: 'string' },
      preflight: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'max-calls': { type: 'string' },
      parallel: { type: 'string' },
    },
  })

  const needs = [
    ['--case', values.case, '--judge-pages', values['judge-pages']],
    ['--judge-set', values['judge-set'], '--judge-pages', values['judge-pages']],
    ['--unjudged', values.unjudged || undefined, '--judge-saved', values['judge-saved']],
  ] as const
  for (const [flag, value, other, set] of needs)
    if (value !== undefined && set === undefined) throw new Error(`${flag} needs ${other}`)
  if (values.preflight && (values['judge-saved'] !== undefined || values['judge-pages'] !== undefined))
    throw new Error('--preflight checks a replay run. Use --dry-run with --judge-saved or --judge-pages')
  if (values['judge-saved'] !== undefined && values['judge-pages'] !== undefined)
    throw new Error('Use --judge-saved or --judge-pages, not both')

  const agents = selectAgents(values.agent ?? 'both')
  const replays = selectNamed(REPLAYS, values.replay, 'replay')
  const runsOf = (replay: Replay) => (values.runs !== undefined ? runCount(values.runs) : replay.isShort ? 5 : 3)
  const parallel = values.parallel === undefined ? undefined : Number(values.parallel)
  if (parallel !== undefined && (!Number.isInteger(parallel) || parallel < 1))
    throw new Error(`--parallel must be a positive whole number, not ${values.parallel}`)
  return { values, agents, replays, runsOf, parallel }
}

/** The Status suite's options, as given. */
export type StatusOptions = ReturnType<typeof statusSelection>['values']
