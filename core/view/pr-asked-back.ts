// A PR the person dismissed, back on the PRs tab once they name it in a message and the agent's reply names it too.

import type { Session } from '../../types'
import { KEPT_PERSON_TURNS } from '../domain/ledger-expiry'
import { sessionPrs } from '../domain/pr-fetch'
import { namedPrs, proseOf } from '../domain/pr-refs'
import { prMarkId } from './pr-rows'
import { withLasts } from './pressed'
import { rowsBeforeDismiss, withUndismissed } from './pr-undo'
import { dismissal, prCloseOf } from './pr-views'

type PrSession = Pick<Session, 'ledger' | 'prViews' | 'place' | 'lastActions'>

const MARK_START = prMarkId('')

/** The refs of the PRs the person dismissed while they were open. */
function dismissedPrs({ lastActions }: Pick<Session, 'lastActions'>): string[] {
  return Object.keys(lastActions).flatMap(id => {
    const ref = id.startsWith(MARK_START) ? id.slice(MARK_START.length) : null
    const mark = ref === null ? null : dismissal(lastActions, ref)

    return ref !== null && mark !== null && prCloseOf(mark).how === 'dismissed' ? [ref] : []
  })
}

/** The PRs of `refs` that `text` names outside its code and quoted lines, each by a link, its repository or its bare number. */
function namedAmong(s: PrSession, refs: string[], text: string): string[] {
  if (refs.length === 0) return []
  const { tracked, repo } = sessionPrs(s)
  const known = [...new Set([...tracked.map(t => t.ref), ...refs])]
  const named = new Set(namedPrs(proseOf(text), known, repo).map(ref => ref.toLowerCase()))

  return refs.filter(ref => named.has(ref.toLowerCase()))
}

/** `s` with the ledger's current turn added to the Dismiss of each PR that `message`, which started or joined it, names. */
export function withDismissedPrsNamed<S extends PrSession>(s: S, message: string): S {
  const marks = namedAmong(s, dismissedPrs(s), message).flatMap(ref => {
    const mark = dismissal(s.lastActions, ref)

    if (!mark) return []
    const namedTurns = [...(mark.namedTurns ?? []), s.ledger.turn].slice(-KEPT_PERSON_TURNS)

    return [[prMarkId(ref), { ...mark, namedTurns }] as const]
  })

  return marks.length === 0 ? s : { ...s, lastActions: { ...s.lastActions, ...Object.fromEntries(marks) } }
}

/**
 * `s` with each dismissed PR that `reply` names back on the PRs tab, when a message the person sent since the Dismiss
 * named it. A reply that names any other dismissed PR leaves it off.
 */
export function withPrsAskedBack<S extends PrSession>(s: S, reply: string): S {
  const asked = dismissedPrs(s).filter(ref =>
    dismissal(s.lastActions, ref)?.namedTurns?.some(turn => s.ledger.personTurns.includes(turn)),
  )
  const back = namedAmong(s, asked, reply)
  if (back.length === 0) return s

  return {
    ...s,
    ledger: back.reduce((ledger, ref) => withUndismissed(ledger, ref, true), s.ledger),
    lastActions: back.reduce((lastActions, ref) => {
      const dismissed = dismissal(lastActions, ref)
      if (!dismissed) return lastActions
      const { lasts, drop } = rowsBeforeDismiss(lastActions, ref, dismissed)

      return withLasts(lastActions, lasts, drop)
    }, s.lastActions),
  }
}
