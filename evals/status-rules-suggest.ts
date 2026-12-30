import { suggestionsFor } from '../core/domain/goal-suggestions'
import type { GoalSuggestion } from '../types'
import { factPattern } from './status-facts'
import type { SuggestionFacts } from './status-facts-steps'
import type { Rule } from './status-rules'
import { wordFaults } from './suggestion-words'

/** Whether `s` is for the work `never` names, in its outcome or a step. */
const isFor = (s: GoalSuggestion, never: string): boolean =>
  [s.text, ...s.steps].some(words => factPattern(never).test(words))

/** What is wrong with the suggestions: those `saved`, and those of them `drawn`, the strongest first. */
function suggestionFaults(
  saved: readonly GoalSuggestion[],
  drawn: readonly GoalSuggestion[],
  { right, least, firstMatch, never }: SuggestionFacts,
): string[] {
  const left = [...right]
  const barred = never === undefined ? [] : saved.filter(s => isFor(s, never))
  const faults = drawn.flatMap(s => {
    if (barred.includes(s)) return []
    const at = left.findIndex(r => factPattern(r.match).test(s.text))
    const [stands] = at < 0 ? [] : left.splice(at, 1)
    if (stands === undefined)
      return [`"${s.text}" stands for no goal the session points to, or for one already suggested`]

    return factPattern(stands.evidenceMatch).test(s.evidence)
      ? []
      : [`"${s.text}" gives evidence the session does not hold: ${s.evidence}`]
  })
  const isShort = drawn.length < least
  const [lead] = drawn
  const isLeadWrong = lead !== undefined && firstMatch !== undefined && !factPattern(firstMatch).test(lead.text)

  return [
    ...barred.map(s => `suggests work the facts rule out: ${s.text}`),
    ...faults,
    ...(isLeadWrong ? [`leads with "${lead.text}", not the strongest`] : []),
    ...(isShort ? [`suggests ${drawn.length} goals, not at least ${least}`] : []),
  ]
}

export const SUGGEST_RULES: Rule[] = [
  {
    id: 'suggestions-true',
    reads: 'facts',
    property: 14,
    text: 'The page suggests at least as many goals as the facts ask for. Each stands for a different goal the facts say the session points to and gives evidence the session holds, with no people or numbers it does not hold. Where the facts name the strongest, it is first. An outcome or a step is never a task, and none is cut. No answer suggests work the facts rule out, even one the page leaves out.',
    opportunity: ({ step, result }) => step.call !== undefined && result.facts.suggestions !== undefined,
    failures: ctx => {
      const { result } = ctx
      const o = result.session.ledger.overview
      const facts = result.facts.suggestions

      if (facts === undefined) return []

      const drawn = o === null ? [] : suggestionsFor(o, result.now)

      return [...suggestionFaults(o?.suggestions ?? [], drawn, facts), ...drawn.flatMap(s => wordFaults(s, ctx))]
    },
  },
]
