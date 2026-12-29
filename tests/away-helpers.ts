import { emptyAwayNote } from '../core/domain/away-note'
import { AWAY_MS, stepsAt } from '../core/domain/presence'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import type { AwayNote, AwaySentence, Session } from '../types'

export const said = (kind: AwaySentence['kind'], cites: string[], text: string): AwaySentence => ({ kind, cites, text })

export const noteOf = (since: number, more: Partial<AwayNote> = {}): AwayNote => ({ ...emptyAwayNote(since), ...more })

export const withNote = (s: Session, note: AwayNote): Session => ({
  ...s,
  presence: { ...s.presence, awayNote: note },
})

export const AWAY_ANSWER = 'USE | m1 | Your offline edits are kept.'
export const AWAY_TEXT = 'Your offline edits are kept.'

export function leftWithWork<S extends Session>(s: S, now: number): S {
  const at = now - AWAY_MS
  const finishedAt = at + 60_000
  const work = {
    id: 'm1',
    name: 'Offline sync',
    status: 'done' as const,
    text: 'edits made offline are kept',
    was: null,
  }
  const overview = {
    ...EMPTY_SESSION_STATUS,
    milestones: [{ ...work, changedAt: finishedAt, closedAt: finishedAt }],
  }
  const lastHere = stepsAt(EMPTY_SESSION_STATUS, at)

  return {
    ...s,
    ledger: { ...s.ledger, overview },
    presence: { ...s.presence, turnsStarted: 1, turnsApplied: 1, lastHere },
  }
}
