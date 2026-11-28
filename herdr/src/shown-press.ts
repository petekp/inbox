import { sessionPrs } from '../../core/domain/pr-fetch'
import type { PressTexts } from '../../core/domain/press-messages'
import type { RowPress } from '../../core/domain/presses'
import { isPrPress } from '../../core/view/pr-press'
import type { PrPress } from '../../core/view/pr-press'
import { applyPress } from '../../core/view/press-reducer'
import { withLasts } from '../../core/view/pressed'
import { GOAL_KEYS_ID } from '../../core/view/status-keys'
import { SETTLED_MS } from '../../core/view/timing'
import type { PressKind, Session } from '../../types'

/** A press the look draws applied before its host applies it, and when it was pressed. */
export type ShownPress = { press: RowPress; at: number }

/** A Mark press sends no comparison, so it needs none of the host's texts for one. */
const NO_COMPARE: PressTexts = { comparePage: '', compareInBackground: false }

/**
 * Whether the look draws `press` applied from the moment it is pressed, as the terminal does: a Mark press on a
 * question, task or finding, such as an answer, Done or Dismiss, whose reply changes the row in one move.
 */
export const isShownAtPress = (press: RowPress | PrPress, kind: PressKind | null): press is RowPress =>
  kind === 'mark' && !isPrPress(press) && press.id !== GOAL_KEYS_ID

/**
 * Session `s` with each of `shown` applied at the time it was pressed, by the reducer every host applies presses with.
 * A host applies a Herdr press at that time too, so its publish draws the same. A press that no longer applies, as one
 * the host already applied, changes nothing.
 */
function withPressesShown<S extends Session>(s: S, shown: readonly ShownPress[]): S {
  return shown.reduce((acc, { press, at }) => {
    const ctx = { ...NO_COMPARE, now: at, turnsStarted: acc.presence.turnsStarted, holdMs: SETTLED_MS }
    const r = applyPress(acc.ledger, acc.lastActions[press.id], press, { ...ctx, sessionPrs: sessionPrs(acc) })
    if ('stale' in r) return acc
    const lasts = r.last ? { [press.id]: r.last } : {}

    return { ...acc, ledger: r.ledger, lastActions: withLasts(acc.lastActions, lasts, r.dropLast ? [press.id] : []) }
  }, s)
}

/** The read `read` with each of `shown` applied to its session, or `read` itself when there are none. */
export const withReadShown = <R extends { session: Session }>(read: R, shown: readonly ShownPress[]): R =>
  shown.length === 0 ? read : { ...read, session: withPressesShown(read.session, shown) }
