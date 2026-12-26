import type { AnswerRow } from '../../core/view/action-plan'
import type { BodyLine, RowBlock } from './blocks'

/** An answer a question's tree draws: its button's id, and the note under the button, or null. */
type Answer = { buttonId: string; note: string | null }

/** The lines of each answer: its button, then its note. */
export const answerBranches = (answers: readonly Answer[]): BodyLine[][] =>
  answers.map(({ buttonId, note }): BodyLine[] => [
    { part: 'answer', optionId: buttonId, text: '', tone: 'muted' },
    ...(note ? [{ part: 'note' as const, text: note, tone: 'muted' as const, isOptionNote: true as const }] : []),
  ])

/** `branches` on the tree that hangs from the row's mark: an arm to each one's first line, and the trunk past the rest. */
export const onTree = (branches: readonly BodyLine[][]): BodyLine[][] =>
  branches.map((lines, branch) => {
    const isLast = branch === branches.length - 1
    return lines.map((l, line): BodyLine => {
      const isArm = line === 0
      if (isArm) return { ...l, tree: isLast ? 'last' : 'tee' }

      return isLast ? l : { ...l, tree: 'trunk' }
    })
  })

export const sideBySideOf = (answers: readonly Answer[], answerRow: AnswerRow | null): Pick<RowBlock, 'sideBySide'> =>
  answerRow ? { sideBySide: { optionIds: answers.map(a => a.buttonId), recLine: answerRow.recLine } } : {}
