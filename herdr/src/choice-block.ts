import type { DecidedChoice } from '../../core/view/decided-line'
import type { Button, Field, ViewChange } from './blocks'
import type { PressLine } from './press-line'

/** A choice the agent made alone, on a line of its own: cut at a word to one line, and whole while it is open. A press on it opens and shuts it. */
export type ChoiceLine = {
  kind: 'choice'
  id: string
  choiceId: string
  title: string
  isOpen: boolean
  change: ViewChange
  isAtEdge: boolean
}

/** What an open choice shows under its line: why, how the person's reply to it went, then Change this or the field it opened. */
export type ChoiceReason = Pick<DecidedChoice, 'id' | 'why'> & {
  kind: 'choice-reason'
  buttons: Button[]
  field: Field | null
  feedback: PressLine | null
  isAtEdge: boolean
}
