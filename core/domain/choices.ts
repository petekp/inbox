import type { Decision, SessionStatus } from '../../types'
import { shortHash } from './short-hash'
import { DECIDED_KEPT, DECIDED_SAVED, sameWordsKey } from './status-limits'

/** The id of a choice the agent made alone, which a reply to it names. It holds no space, which would make it a PR row's. */
export const choiceId = ({ at, what }: Pick<Decision, 'at' | 'what'>): string => `choice-${shortHash(`${at} ${what}`)}`

export const isChoiceId = (id: string): boolean => id.startsWith('choice-') && /^choice-[0-9a-f]{1,14}$/.test(id)

/** How long a choice stays on the page after a look first showed the line that counts it, when the person never opens it. */
export const CHOICE_KEPT_MS = 24 * 60 * 60_000

/** The choice `id` names, or null once the Status no longer keeps it. */
export const choiceOf = (o: Pick<SessionStatus, 'decided'> | null | undefined, id: string): Decision | null =>
  o?.decided?.find(d => choiceId(d) === id) ?? null

/** The choices that stand: the newest `DECIDED_KEPT`, without each one that a later one says again or turns around. */
export function standingChoices(decided: readonly Decision[]): Decision[] {
  const lastOf = new Map(decided.map(d => [sameWordsKey(d.what), d]))
  const last = new Set(lastOf.values())

  return decided.filter(d => last.has(d)).slice(-DECIDED_KEPT)
}

/**
 * The choices the page can show: those that stand, and those `held` names, which the person is replying to. A held one
 * shows beside a later one that turns it around.
 */
export function shownChoices(decided: readonly Decision[], held: ReadonlySet<string>): Decision[] {
  const standing = standingChoices(decided)

  return decided.filter(d => standing.includes(d) || held.has(choiceId(d)))
}

/**
 * The choices a save keeps: those the page can show, and the newest `DECIDED_SAVED`. A page that a pointer keeps in
 * place can still show one that a later choice replaced.
 */
export function savedChoices(decided: readonly Decision[], held: ReadonlySet<string>): Decision[] {
  const shown = shownChoices(decided, held)

  return decided.filter((d, n) => n >= decided.length - DECIDED_SAVED || shown.includes(d))
}
