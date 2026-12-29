import type { Session } from '../../types'
import type { Host } from '../domain/model-text'
import { planLeftText, withAgentToldLeft } from '../domain/status-agent-plan'
import { agentPlanLeftFor, withLeftPlanReleased } from '../domain/status-goal-gate'
import { statusChanged } from './session-status'

/**
 * A prompt's notes at `now`, with one more when the work left the milestones the agent set and it has not read so yet.
 * The Status then holds that it has, so it reads the note once.
 */
export function withPlanLeftNote<S extends Session>(
  host: Host,
  r: { state: S; notes: string[] },
  now: number,
): { state: S; notes: string[] } {
  const o = r.state.ledger.overview
  const isUntold = o !== null && o.goal?.isAgentToldLeft !== true
  const leftFor = isUntold ? agentPlanLeftFor(o, now) : null
  if (o === null || leftFor === null) return r

  return {
    state: { ...r.state, ledger: { ...r.state.ledger, overview: withAgentToldLeft(o) } },
    notes: [...r.notes, planLeftText(host, o, leftFor)],
  }
}

/** The session at the end of a turn at `now`, as `withLeftPlanReleased` says. A cancelled turn has no `reply`, and changes nothing. */
export const withLeftPlanChecked = <S extends Session>(s: S, reply: string, now: number): S =>
  reply.trim() === '' ? s : statusChanged(s, o => (o === null ? null : withLeftPlanReleased(o, now)))
