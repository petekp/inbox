import { parseArgs } from 'node:util'

import { runCount } from './harness'
import type { Agent, Replay } from './status-replay'
import { REPLAYS } from './status-replays'

const AGENTS: Record<string, Agent[]> = { both: ['claude', 'codex'], claude: ['claude'], codex: ['codex'] }

export function statusSelection(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      agent: { type: 'string', default: 'both' },
      runs: { type: 'string' },
      replay: { type: 'string' },
      judge: { type: 'boolean', default: false },
      'judge-pages': { type: 'string' },
      'judge-set': { type: 'string' },
      without: { type: 'string' },
      out: { type: 'string' },
    },
  })

  const agents = AGENTS[values.agent]
  if (!agents) throw new Error(`Unknown --agent ${values.agent}. Use claude, codex or both.`)
  const wanted = values.replay?.split(',')
  const unknown = (wanted ?? []).filter(n => !REPLAYS.some(r => r.name === n))
  if (unknown.length > 0) throw new Error(`Unknown --replay ${unknown.join(', ')}`)
  const replays = REPLAYS.filter(r => !wanted || wanted.includes(r.name))
  const runsOf = (replay: Replay) => (values.runs !== undefined ? runCount(values.runs) : replay.isShort ? 5 : 3)
  return { values, agents, replays, runsOf }
}
