import { CLAUDE_CODE, type Host } from '../core/domain/model-text'
import { GOAL_HELD_MS, GOAL_LEFT_SUBJECTS } from '../core/domain/status-limits'
import { applyStatus } from '../core/domain/status-ops'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { recorded } from '../core/runtime/session-presses'
import { notePrompt } from '../core/runtime/session-turns'
import { emptySession } from '../core/view/session-files'
import type { Session, SessionStatus } from '../types'
import { MIN, NO_ASKS, opsOf } from './status-helpers'

export const PHASES = ['Export', 'Import', 'Search', 'Tags', 'Sharing', 'Sync', 'Widgets', 'Beta', 'Launch']
export const phases = (names = PHASES) => names.map(name => ({ name }))
export const GOAL = 'Notes 3.0 in the store'

export const holding = (overview: SessionStatus | null): Session => {
  const s = emptySession()
  return { ...s, ledger: { ...s.ledger, overview } }
}

export const call = (s: Session, args: Record<string, unknown>, now: number, host: Host = CLAUDE_CODE) =>
  recorded(host, s, 'set_milestones', args, now, TOOL_FIELDS, null)

export const statusOf = (s: Session): SessionStatus => {
  const o = s.ledger.overview
  if (o === null) throw new Error('the session has no Status')
  return o
}

export const listed = (s: Session) => statusOf(s).milestones.map(m => `${m.id} ${m.name} ${m.status}`)
export const answered = (s: Session, lines: string, now: number) =>
  holding(applyStatus(statusOf(s), { kind: 'ops', ops: opsOf(lines) }, now, NO_ASKS))
export const planned = () => call(holding(null), { goal: GOAL, milestones: phases() }, MIN).state

export const LEFT_AT = 2 * MIN + GOAL_HELD_MS
const otherWork = Array.from({ length: GOAL_LEFT_SUBJECTS }, (_, at) => `NEW: working | Site page ${at} | drafting`)
export const leftBehind = (s: Session) =>
  answered(s, otherWork.map((line, at) => `${line}\nSERVES: s${at + 1} | -`).join('\n'), LEFT_AT)
export const prompted = (s: Session, now: number) => notePrompt(CLAUDE_CODE, s, 'Go on', false, null, true, now)
export const outOfDate = (notes: string[]) => notes.filter(note => note.includes('look out of date'))
