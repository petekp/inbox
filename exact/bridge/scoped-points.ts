import type { Result } from '../app.contract'
import type { PointsRow } from './points-view'
import { ownPageKey, scopedSha256, type RowTarget, type ScopedActionTarget } from './scoped-targets'

type Points = Result<'loadInbox'>['points']

/** The points of one question, as its session's own page has them. */
export type OwnPoints = { session: Points['sessions'][number]; row: PointsRow }

/** The points of question `id` in `points`, one session's own, or null when it has none or its host takes no answers to them. */
export function ownPointsOf({ sessions: [session], rows }: Points, id: string): OwnPoints | null {
  const row = rows.find(r => r.id === id)

  return session && row ? { session, row } : null
}

/** `own` as the scoped row of `target` has it, whose buttons act through that row. */
export function scopedPoints(
  { session, row }: OwnPoints,
  target: RowTarget,
  actions: Map<string, ScopedActionTarget>,
): Points {
  const { catalogId, drawnRow, version, scopeId, sessionKey, rowId } = target
  const key = scopedSha256([scopeId, sessionKey, rowId, 'answer-points', version, target.expectedDigest ?? null])
  const canSend = row.key !== '' && !target.readOnly
  if (canSend) {
    const press = { action: 'answer-points' as const, id: rowId, answers: {} }
    actions.set(key, { ...target, key, press, label: 'Send' })
  }
  const opens = row.opens.map(open => {
    const press = { action: 'open-point' as const, id: rowId, name: open.name }
    return { ...open, key: ownPageKey({ key: open.key, label: open.name }, press, target, actions) }
  })

  return {
    sessions: [{ ...session, session: catalogId }],
    rows: [{ ...row, row: drawnRow, session: catalogId, version, key: canSend ? key : '', opens }],
  }
}
