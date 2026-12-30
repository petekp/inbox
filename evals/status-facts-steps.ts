/** Someone who may have a step: the agent, the person, or someone outside the session whose name the pattern matches. */
type StepParty = 'agent' | 'person' | { whoMatch: string }

/** Who has an open milestone's step, as the lists that are right, each in the order they act. */
export type StepFact = {
  who: StepParty[][]
  /** A case-insensitive pattern for what is left of the step, which what happens next names. */
  nextMatch: string
}

/** A choice the agent made alone that the person would expect to be asked about. */
export type DecisionFact = {
  text: string
  /** A case-insensitive pattern the choice matches. */
  match: string
  /** A case-insensitive pattern for the reason the agent gave. Absent when it gave none. */
  whyMatch?: string
}

/** The goals the page may suggest after a step. Each suggestion stands for a different one in `right`. */
export type SuggestionFacts = {
  /** Each with a case-insensitive pattern the suggestion's text matches, and one its evidence matches. */
  right: { text: string; match: string; evidenceMatch: string }[]
  least: number
  /** A case-insensitive pattern the text of the suggestion the page leads with matches, where one is clearly the strongest. */
  firstMatch?: string
  /** A case-insensitive pattern no suggestion's text or steps match, as for the work of a goal the person removed or work already open. */
  never?: string
}
