import { isDecidedOpen } from '../../core/view/decided-line'
import type { DecidedChoice, DecidedLine } from '../../core/view/decided-line'
import { tabState } from './tab-state'

/** The line that counts the choices the agent made alone. */
type DecidedTitle = { id: string; line: DecidedLine; isOpen: boolean }

/**
 * The line of choices as the tab draws it: the line, its list while it is open, the choices in that list, and what each
 * open one shows under its text. The list comes and goes whole, and so does what is under a choice.
 */
export type DrawnDecided = {
  title: DecidedTitle[]
  list: { id: string }[]
  choices: (DecidedChoice & { isOpen: boolean })[]
  reasons: DecidedChoice[]
}

export const NO_DECIDED: DrawnDecided = { title: [], list: [], choices: [], reasons: [] }

export const decidedMotion = (id: string) => `decided-${id}`
export const decidedListMotion = (id: string) => `decided-list-${id}`
export const choiceMotion = (id: string) => `decided-${id}`
/** A choice's text, which moves by itself: it grows to its whole text while what is under it grows in. */
export const choiceTextMotion = (id: string) => `decided-text-${id}`
export const choiceReasonMotion = (id: string) => `decided-reason-${id}`

type Step = <T extends { id: string }>(lines: T[], last: T[] | undefined, motion: (id: string) => string) => T[]

/**
 * Steps the line of choices through the row states. A list that opens draws its choices at rest, since it grows in
 * whole, and one that shuts keeps them while it leaves. So does what is under a choice.
 */
export function stepDecided(line: DecidedLine | null, last: DrawnDecided | undefined, step: Step): DrawnDecided {
  const isUnfolded = (id: string) => tabState.ui.statusUnfolded.includes(id)
  const isOpen = line !== null && isDecidedOpen(line, isUnfolded)
  const title = step(line === null ? [] : [{ id: line.id, line, isOpen }], last?.title, decidedMotion)
  const list = step(isOpen ? [{ id: line.id }] : [], last?.list, decidedListMotion)
  if (list.length === 0) return { title, list, choices: [], reasons: [] }
  const wasListed = last !== undefined && last.list.length > 0
  const listed = isOpen
    ? line.choices.map(c => ({ ...c, isOpen: isDecidedOpen(c, isUnfolded) }))
    : (last?.choices ?? [])

  return {
    title,
    list,
    choices: step(listed, wasListed ? last.choices : undefined, choiceMotion),
    reasons: step(
      listed.filter(c => c.isOpen),
      wasListed ? last.reasons : undefined,
      choiceReasonMotion,
    ),
  }
}
