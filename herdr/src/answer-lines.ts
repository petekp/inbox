import type { AnswerRow } from '../../core/view/action-plan'
import type { BodyLine, RowBlock } from './blocks'

/** An answer a question's tree draws: its button's id, and the note under the button, or null. */
type Answer = { buttonId: string; note: string | null }

/** The lines of each answer: its button, then its note. */
const answerBranches = (answers: readonly Answer[]): BodyLine[][] =>
  answers.map(({ buttonId, note }): BodyLine[] => [
    { part: 'answer', optionId: buttonId, text: '', tone: 'muted' },
    ...(note ? [{ part: 'note' as const, text: note, tone: 'muted' as const, isOptionNote: true as const }] : []),
  ])

/** The lines of `answers` on the row's trunk: an arm to each button, and the trunk past each note but the last. */
export const answerLines = (answers: readonly Answer[]): BodyLine[] =>
  answerBranches(answers).flatMap((lines, branch, branches) => {
    const isLast = branch === branches.length - 1
    return lines.map((l, line): BodyLine => {
      const isArm = line === 0
      if (isArm) return { ...l, tree: isLast ? 'last' : 'tee' }

      return isLast ? l : { ...l, tree: 'trunk' }
    })
  })

export const sideBySideOf = (answers: readonly Answer[], answerRow: AnswerRow | null): Pick<RowBlock, 'sideBySide'> =>
  answerRow ? { sideBySide: { optionIds: answers.map(a => a.buttonId), recLine: answerRow.recLine } } : {}
