import type { Decision, SessionStatus } from '../../types'
import { shortHash } from './short-hash'

/** The id of a choice the agent made alone, which a reply to it names. It holds no space, which would make it a PR row's. */
export const choiceId = ({ at, what }: Pick<Decision, 'at' | 'what'>): string => `choice-${shortHash(`${at} ${what}`)}`

export const isChoiceId = (id: string): boolean => /^choice-[0-9a-f]{1,14}$/.test(id)

/** The choice `id` names, or null once the Status no longer keeps it. */
export const choiceOf = (o: Pick<SessionStatus, 'decided'> | null | undefined, id: string): Decision | null =>
  o?.decided?.find(d => choiceId(d) === id) ?? null
