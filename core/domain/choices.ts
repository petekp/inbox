import type { Decision, SessionStatus } from '../../types'
import { shortHash } from './short-hash'
import { DECIDED_KEPT, hasSameWords } from './status-limits'

/** The id of a choice the agent made alone, which a reply to it names. It holds no space, which would make it a PR row's. */
export const choiceId = ({ at, what }: Pick<Decision, 'at' | 'what'>): string => `choice-${shortHash(`${at} ${what}`)}`

export const isChoiceId = (id: string): boolean => /^choice-[0-9a-f]{1,14}$/.test(id)

/** The choice `id` names, or null once the Status no longer keeps it. */
export const choiceOf = (o: Pick<SessionStatus, 'decided'> | null | undefined, id: string): Decision | null =>
  o?.decided?.find(d => choiceId(d) === id) ?? null

/** The choices that stand: the newest `DECIDED_KEPT`, without each one that a later one says again or turns around. */
export function standingChoices(decided: readonly Decision[]): Decision[] {
  const isSaidLater = (d: Decision, n: number) => decided.slice(n + 1).some(later => hasSameWords(later.what, d.what))

  return decided.filter((d, n) => !isSaidLater(d, n)).slice(-DECIDED_KEPT)
}

/** The choices a save keeps: those that stand, and those `held` names, which the person is replying to. */
export function keptChoices(decided: readonly Decision[], held: ReadonlySet<string>): Decision[] {
  const standing = standingChoices(decided)

  return decided.filter(d => standing.includes(d) || held.has(choiceId(d)))
}

/** The choices the page can show: a held one in place of the later one that says it again. */
export function shownChoices(decided: readonly Decision[], held: ReadonlySet<string>): Decision[] {
  const replied = decided.filter(d => held.has(choiceId(d)))
  const isHidden = (d: Decision) => !replied.includes(d) && replied.some(r => hasSameWords(r.what, d.what))

  return keptChoices(decided, held).filter(d => !isHidden(d))
}
