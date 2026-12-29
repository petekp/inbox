import { shortHash } from '../domain/short-hash'
import type { SessionKey } from '../domain/session-tree'
import type { NextRow } from './next-session'
import { holdsUp } from './scoped-cards'
import { saidBy } from './still-page'

export const PUT_AWAY_COPY = { notNow: 'Not now', settled: 'Put away', undo: 'Undo' } as const

/** A row the person put away from the empty tabs: its id, the session that has it, what it asked then, and when. */
export type PutAway = { id: string; sessionKey: SessionKey; asked: string; at: number }

function wordsOf(next: NextRow): readonly unknown[] {
  // An agent's words come from the session that started it and can change during one wait, so the wait's start tells.
  if (next.is === 'agent')
    return next.agent.since === null ? [next.agent.title, next.agent.summary] : [next.agent.since]
  if (next.is === 'finding') {
    const { kind, title, detail, path } = next.row.finding
    return [kind, title, detail, path]
  }
  // A stop or a dialog keeps its id and can keep its words, so its time tells a new one from the last.
  return [saidBy(next.row), holdsUp(next.row) ? next.row.ask.at : null]
}

/** What `next` asks, as a short hash. Its age is no part of it. */
export const askedBy = (next: NextRow): string => shortHash(JSON.stringify(wordsOf(next)))

/** Whether `next` is put away: it is in `putAway` and still asks what it did then. */
export const isPutAway = (next: NextRow, putAway: readonly PutAway[]): boolean =>
  putAway.some(p => p.id === next.id && p.asked === askedBy(next))
