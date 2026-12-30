import { shortHash } from '../domain/short-hash'
import type { SessionKey } from '../domain/session-tree'
import { holdsUp, type CardRow } from './scoped-cards'
import { saidBy } from './still-page'

export const PUT_AWAY_COPY = { notNow: 'Not now', settled: 'Put away', undo: 'Undo' } as const

/** A row the person put away from the list of projects: its id, the session that has it, what it asked then, and when. */
export type PutAway = { id: string; sessionKey: SessionKey; asked: string; at: number }

/** The session whose terminal or page a row's presses go to. */
export const sessionOf = (row: CardRow): SessionKey => (row.is === 'agent' ? row.agent.opens : row.row.sessionKey)

function wordsOf(row: CardRow): readonly unknown[] {
  // An agent's words come from the session that started it and can change during one wait, so the wait's start tells.
  if (row.is === 'agent') return [row.agent.since]
  // A stop or a dialog keeps its id and can keep its words, so its time tells a new one from the last.
  return [saidBy(row.row), holdsUp(row.row) ? row.row.ask.at : null]
}

/** Whether `row` can be put away: a later wait of an agent can be told from this one only by when each began. */
export const canPutAway = (row: CardRow): boolean => row.is !== 'agent' || row.agent.since !== null

/** What `row` asks, as a short hash. Its age is no part of it. */
export const askedBy = (row: CardRow): string => shortHash(JSON.stringify(wordsOf(row)))

/** Whether `row` is put away: it is in `putAway` and still asks what it did then. */
export const isPutAway = (row: CardRow, putAway: readonly PutAway[]): boolean =>
  canPutAway(row) && putAway.some(p => p.id === row.id && p.asked === askedBy(row))
