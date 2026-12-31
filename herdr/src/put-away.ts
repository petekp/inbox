import type { PutAway } from '../../core/view/put-away'
import { isSettledInPlace, nextFoldAt, SETTLED_MS } from '../../core/view/timing'
import type { UiState } from '../../core/view/ui-controller-types'
import type { DrawnProjects } from './draw-project-list'

/** The shared value that lists the rows put away from the empty tabs. Herdr saves it across restarts. */
export const PUT_AWAY_KEY = 'inbox.put-away-rows'

/** How many rows it lists at most, since a session that is gone for good never says that its rows are. */
const MOST_KEPT = 200

/** The Herdr app's calls for shared values. Older Herdr apps have none. */
export type SharedValues = { shared?(key: string): unknown; setShared?(key: string, value: unknown): unknown }

type Tasks = { startTask(body: () => Promise<void>, refused: () => void): void }

/** A press of Not now on a row, or of the Undo that brings it back. */
export type PutAwayPress = { is: 'not-now' | 'undo'; row: Omit<PutAway, 'at'> }

/** A row put away just now, which keeps its place with its Undo, and when that next changes. */
export type SettlingAway = { row: PutAway; canUndo: boolean; wakeAt: number | null }

/** The put-away rows as a list's rows are built from them. */
export type PutAwayDraw = {
  /** Whether Herdr can save one, without which no row offers Not now. */
  canSave: boolean
  /** Those that no empty tab lists. */
  rows: readonly PutAway[]
  settling: readonly SettlingAway[]
}

type ListUse = Pick<UiState, 'shownSince' | 'timesAway' | 'listInput'>

const isSaved = (x: unknown): x is PutAway => {
  if (typeof x !== 'object' || x === null) return false
  const { id, sessionKey, asked, at } = x as Record<string, unknown>
  return [id, sessionKey, asked].every(text => typeof text === 'string') && typeof at === 'number'
}

/** The rows the person put away from the empty tabs, which every panel in the app shares. */
export class PutAwayRows {
  constructor(private readonly app: SharedValues) {}

  private get rows(): readonly PutAway[] {
    const saved = this.app.shared?.(PUT_AWAY_KEY)
    return Array.isArray(saved) ? saved.filter(isSaved) : []
  }

  private save(rows: readonly PutAway[]): void {
    this.app.setShared?.(PUT_AWAY_KEY, rows.slice(-MOST_KEPT))
  }

  press({ is, row }: PutAwayPress, now: number): void {
    const others = this.rows.filter(r => r.id !== row.id)
    this.save(is === 'undo' ? others : [...others, { ...row, at: now }])
  }

  /** Drops the rows `gone`, which their sessions no longer have, in a task of its own. */
  forget(gone: readonly string[], cx: Tasks): void {
    if (gone.length === 0) return
    cx.startTask(
      async () => this.save(this.rows.filter(row => !gone.includes(row.id))),
      () => {},
    )
  }

  /** What a list that last drew `lastProjects` draws of them at `now`. A row the person writes a reply on stays as it is. */
  drawInput(
    { lastProjects, typing }: { lastProjects: DrawnProjects; typing: string | null },
    { shownSince, timesAway, listInput }: ListUse,
    now: number,
  ): PutAwayDraw {
    const canSave = this.app.shared !== undefined && this.app.setShared !== undefined
    const rows = this.rows.filter(r => r.id !== typing)
    const isShown = (row: PutAway) => lastProjects.rows.some(r => r.id === row.id)
    const use = { shownSince, timesAway, listInput, now, lastTypedMessageAt: null, settleWindowMs: SETTLED_MS }
    const settling = rows.filter(isShown).flatMap((row): SettlingAway[] => {
      const canUndo = now - row.at < SETTLED_MS
      const state = { at: row.at, offersUndo: true, delivery: null }
      if (!isSettledInPlace(state, { ...use, pressOutSince: null })) return []
      return [{ row, canUndo, wakeAt: nextFoldAt([state], use) }]
    })

    return { canSave, rows: rows.filter(r => !settling.some(s => s.row === r)), settling }
  }
}
