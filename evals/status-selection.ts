import { parseArgs } from 'node:util'

import { runCount } from './harness'
import { selectNamed } from './selection'
import type { Agent, Replay } from './status-replay'
import { REPLAYS } from './status-replays'

const AGENTS: Record<string, Agent[]> = { both: ['claude', 'codex'], claude: ['claude'], codex: ['codex'] }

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
    },
  })

  const agents = AGENTS[values.agent]
  if (!agents) throw new Error(`Unknown --agent ${values.agent}. Use claude, codex or both.`)
  const replays = selectNamed(REPLAYS, values.replay, 'replay')
  const runsOf = (replay: Replay) => (values.runs !== undefined ? runCount(values.runs) : replay.isShort ? 5 : 3)
  return { values, agents, replays, runsOf }
}
