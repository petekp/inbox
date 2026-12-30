import { suggestionsFor } from '../core/domain/goal-suggestions'
import type { GoalSuggestion } from '../types'
import { factPattern } from './status-facts'
import type { SuggestionFacts } from './status-facts-steps'
import type { Rule } from './status-rules'

/** What is wrong with the suggestions in `drawn`, the strongest first. */
function suggestionFaults(drawn: readonly GoalSuggestion[], { right, least, never }: SuggestionFacts): string[] {
  const left = [...right]
  const faults = drawn.flatMap(s => {
    const outcome = [s.text, ...s.steps].join(' | ')
    if (never !== undefined && factPattern(never).test(outcome)) return [`suggests what the person took off: ${s.text}`]
    const at = left.findIndex(r => factPattern(r.match).test(s.text))
    const [stands] = at < 0 ? [] : left.splice(at, 1)
    if (stands === undefined)
      return [`"${s.text}" stands for no goal the session points to, or for one already suggested`]

    return factPattern(stands.evidenceMatch).test(s.evidence)
      ? []
      : [`"${s.text}" gives evidence the session does not hold: ${s.evidence}`]
  })
  const isShort = drawn.length < least

  return isShort ? [...faults, `suggests ${drawn.length} goals, not at least ${least}`] : faults
}

export const SUGGEST_RULES: Rule[] = [
  {
    id: 'suggestions-true',
    reads: 'facts',
    property: 14,
    text: 'The page suggests at least as many goals as the facts ask for. Each stands for a different goal the facts say the session points to and gives evidence the session holds, and none is for work the person took off.',
    opportunity: ({ step, result }) => step.call !== undefined && result.facts.suggestions !== undefined,
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const facts = result.facts.suggestions

      return facts === undefined ? [] : suggestionFaults(o === null ? [] : suggestionsFor(o, result.now), facts)
    },
  },
]
