import { sessionPrs } from '../domain/pr-fetch'
import type { AnswerMessage, PressTexts } from '../domain/press-messages'
import { isReplyAction } from '../domain/presses'
import type { RowPress } from '../domain/presses'
import { withMilestoneOfferSettled } from './milestone-offer-settled'
import { isPrPress } from './pr-press'
import type { PrPress } from './pr-press'
import { applyPress } from './press-reducer'
import { withLasts } from './pressed'
import { GOAL_KEYS_ID } from './status-keys'
import type { PressKind, Session } from '../../types'

/** A press a look draws applied before its host applies it, and when it was pressed. */
export type ShownPress = { press: RowPress; at: number }

/**
 * What a host's apply of a press reads besides the session: its settle window, which an answer or a Fix waits out
 * before it sends, and how it words an answer.
 */
type ShownPressHost = { holdMs: number; answerMessage?: AnswerMessage }

/** A Mark press sends no comparison, so it needs none of the host's texts for one. */
const NO_COMPARE: PressTexts = { comparePage: '', compareInBackground: false }

/**
 * Whether a look draws `press` applied from the moment it is pressed, as the terminal does: a press on a question, task
 * or finding whose reply changes the row in one move. Those are a Mark press, such as an answer, Done or Dismiss, a
 * press that hands work off, such as Fix or a typed reply, and an Undo or Cancel of one.
 */
export const isShownAtPress = (press: RowPress | PrPress, kind: PressKind | null): press is RowPress => {
  if (isPrPress(press) || press.id === GOAL_KEYS_ID || press.action === 'resume') return false

  return kind === 'mark' || kind === 'handoff' || isReplyAction(press.action) || press.action === 'undo'
}

/**
 * Session `s` with each of `shown` applied at the time it was pressed, by the reducer every host applies presses with.
 * A host applies a press a look sends with its press time at that time too, so its answer draws the same. A press that
 * no longer applies, as one the host already applied, changes nothing.
 */
export function withPressesShown<S extends Session>(s: S, shown: readonly ShownPress[], host: ShownPressHost): S {
  return shown.reduce((acc, { press, at }) => {
    const ctx = { ...NO_COMPARE, ...host, now: at, turnsStarted: acc.presence.turnsStarted }
    const r = applyPress(acc.ledger, acc.lastActions[press.id], press, { ...ctx, sessionPrs: sessionPrs(acc) })
    if ('stale' in r) return acc
    const lasts = r.last ? { [press.id]: r.last } : {}

    return withMilestoneOfferSettled({
      ...acc,
      ledger: r.ledger,
      lastActions: withLasts(acc.lastActions, lasts, r.dropLast ? [press.id] : []),
    })
  }, s)
}
