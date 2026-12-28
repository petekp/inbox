import type { AnswerRow } from '../../core/view/action-plan'
import type { BodyLine, Button, RowBlock } from './blocks'

/** An answer a question's tree draws: its button's id, and the note under the button, or null. */
type Answer = { buttonId: string; note: string | null }

/** The lines of each answer: its button, then its note. */
export const answerLines = (answers: readonly Answer[]): BodyLine[] =>
  answers.flatMap(({ buttonId, note }): BodyLine[] => [
    { part: 'answer', optionIds: [buttonId], text: '', tone: 'muted' },
    ...(note ? [{ part: 'note' as const, text: note, tone: 'muted' as const, isOptionNote: true as const }] : []),
  ])

/** The line of a task's steps and results among `buttons`, side by side. */
export const resultsLine = (buttons: readonly Button[]): BodyLine => ({
  part: 'answers',
  optionIds: buttons.filter(b => b.isOption).map(b => b.id),
  text: '',
  tone: 'muted',
})

export const sideBySideOf = (answers: readonly Answer[], answerRow: AnswerRow | null): Pick<RowBlock, 'sideBySide'> =>
  answerRow ? { sideBySide: { optionIds: answers.map(a => a.buttonId), recLine: answerRow.recLine } } : {}
