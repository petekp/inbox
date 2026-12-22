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
      agent: { type: 'string', default: 'both' },
      runs: { type: 'string' },
      replay: { type: 'string', multiple: true },
      judge: { type: 'boolean', default: false },
      'judge-pages': { type: 'string' },
      'judge-set': { type: 'string' },
      without: { type: 'string' },
      out: { type: 'string' },
      preflight: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'max-calls': { type: 'string' },
    },
  })

  const agents = selectAgents(values.agent)
  const replays = selectNamed(REPLAYS, values.replay, 'replay')
  const runsOf = (replay: Replay) => (values.runs !== undefined ? runCount(values.runs) : replay.isShort ? 5 : 3)
  return { values, agents, replays, runsOf }
}
