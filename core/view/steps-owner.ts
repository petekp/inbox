/** Who has a step: the person, in the tone of the ask that waits on them, or each one who still acts on it, in order. */
export type StepOwner = { text: string; tone: 'needsYou' | 'tasks' | null }

const AGENT_TEXT = 'Agent'
const REVIEWER_TEXT = 'Reviewer'

/**
 * Who the STEP line says still acts, as "Agent, then you". A step under way is the agent's now, whatever the line says,
 * and a person who has answered what held it up has no part left ahead of the others.
 */
function ownerText(who: readonly string[], isAgentOnIt: boolean, hasPersonAnswered: boolean): string | null {
  if (isAgentOnIt && who[0] !== 'agent') return AGENT_TEXT
  const left = hasPersonAnswered && who[0] === 'person' ? who.slice(1) : who
  const text = left.map(x => (x === 'person' ? 'you' : x)).join(', then ')

  return text === '' ? null : text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Who has a step whose STEP line names `who`. `heldTone` is the tone of what waits on the person under it, or null.
 * `isReviewAwaited` says a PR under it waits for a reviewer, who has the step when the line names nobody.
 */
export function stepOwner(
  who: readonly string[],
  on: {
    heldTone: 'needsYou' | 'tasks' | null
    isAgentOnIt: boolean
    hasPersonAnswered: boolean
    isReviewAwaited: boolean
  },
): StepOwner | null {
  if (on.heldTone) return { text: 'You', tone: on.heldTone }
  const isReviewers = who.length === 0 && !on.isAgentOnIt && on.isReviewAwaited
  const text = isReviewers ? REVIEWER_TEXT : ownerText(who, on.isAgentOnIt, on.hasPersonAnswered)

  return text === null ? null : { text, tone: null }
}
