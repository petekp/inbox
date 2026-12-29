/** Who a step waits on: the person, in the tone of the ask that waits on them, or someone else, by name. */
export type StepOwner = { text: string; tone: 'needsYou' | 'tasks' | null }

const PERSON_TEXT = 'Needs you'
const REVIEWER_NAME = 'reviewer'
const waitsOn = (name: string) => `Waits on ${name}`

/**
 * Who a step waits on now, or null while the agent has it or nobody does. The step's STEP line names `who` still acts, in
 * order, and only the first counts, once the step can start. A step under way is the agent's, whatever the line says, and
 * a person who has answered what held it up no longer holds it.
 *
 * `heldTone` is the tone of what waits on the person under the step, or null. `isReviewAwaited` says a PR under it waits
 * for a reviewer, who holds the step when the line names nobody.
 */
export function stepOwner(
  who: readonly string[],
  on: {
    heldTone: 'needsYou' | 'tasks' | null
    isAgentOnIt: boolean
    /** Whether it has begun, or no unfinished step comes before it. */
    canStart: boolean
    hasPersonAnswered: boolean
    isReviewAwaited: boolean
  },
): StepOwner | null {
  if (on.heldTone) return { text: PERSON_TEXT, tone: on.heldTone }
  if (on.isAgentOnIt) return null
  if (who.length === 0) return on.isReviewAwaited ? { text: waitsOn(REVIEWER_NAME), tone: null } : null
  const isPersonPast = on.hasPersonAnswered && who[0] === 'person'
  const next = isPersonPast ? who[1] : who[0]
  if (!on.canStart || next === undefined || next === 'agent') return null

  return { text: next === 'person' ? PERSON_TEXT : waitsOn(next), tone: null }
}

/**
 * The least room a step's name takes beside its owner, where it wraps to two lines at most. With less, every look draws
 * the owner under the name. `widthOf` measures text as the look draws it.
 */
export function leastNameRoom(name: string, widthOf: (text: string) => number): number {
  const words = name.split(' ')
  const linesAt = words.map((_, at) => [words.slice(0, at).join(' '), words.slice(at).join(' ')])

  return Math.min(...linesAt.map(lines => Math.max(...lines.map(widthOf))))
}
