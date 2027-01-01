import { isGoalBarShown } from '../../core/view/goal-bar'
import type { GoalBar } from '../../core/view/goal-bar'
import type { GoalResultView } from '../../core/view/goal-result-view'
import { deliveryLabel } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import { goalEditOf } from '../../core/view/status-keys'
import type { StatusRow } from '../../core/view/status-page'
import type { LooseAskRow, StepRow, StepsPage } from '../../core/view/steps-left'
import type { OtherPrs, StepsFold } from '../../core/view/steps-other'
import { isNoteOpen } from '../../core/view/steps-note'
import type { StepsNote } from '../../core/view/steps-note'
import { seenByLine } from '../../core/view/steps-rows'
import { CONTINUE_LABEL } from '../../core/view/steps-summary'
import type { StepsStop } from '../../core/view/steps-summary'
import type { SuggestedGoal } from '../../core/view/suggested-goals'
import { stepLines } from './tab-line-steps'
import { goalLineMotion, statusRowMotion } from './tab-motion-keys'
import { outOn } from './tab-press'
import { tabState } from './tab-state'
import { stepFolded } from './tab-work-fold-steps'
import type { DrawnFolded } from './tab-work-fold-steps'

type WorkFold = Extract<StatusRow, { kind: 'work-fold' }>

/**
 * A row of the page's lists. A subject row draws one of the goal's steps when it has `step`, and the line of PRs that
 * belong to no work when it has `otherPrs`.
 */
export type StatusListRow =
  (Exclude<StatusRow, WorkFold> & { step?: StepRow; otherPrs?: OtherPrs }) | (Omit<WorkFold, 'id'> & { id: string })

/** The goal's progress bar, under one id for every goal, so a new goal's bar takes the place of the last one's. */
type BarLine = { id: string; bar: GoalBar }

/** What the met goal made, under one id, so a second result takes the place of the first. */
export type ResultLine = { id: string; result: GoalResultView }

/** The goals the page suggests above a met goal, under one id, so they come and go as one block. */
export type SuggestedLine = { id: string; suggested: SuggestedGoal[] }

/** A line under the goal's text. `isSent` says that Tell the agent to continue was sent, or is on its way. */
export type HeadLine =
  | { id: 'was' | 'summary'; text: string }
  | { id: 'continue'; isSent: boolean }
  | { id: 'failure'; text: string; isError: boolean }

/** The note on what changed while the person was away. */
type NoteTitle = { id: string; note: StepsNote; isOpen: boolean }

/** The note's text, which comes and goes whole as it opens and shuts. */
export type NoteText = { id: string } & Pick<StepsNote, 'sentences' | 'later' | 'decidedTitle' | 'decided'>

/**
 * The Status page as the tab draws it, with the lines still leaving in the places they had: the goal's bar, what the
 * goal made and the lines under it, the note and its text while it is open, the steps with their rows and the fold of
 * finished ones, and the parts after them. `folded` holds the rows of each open fold, and `seen` the work each line shows.
 */
export type DrawnStatus = {
  suggested: SuggestedLine[]
  bar: BarLine[]
  result: ResultLine[]
  head: HeadLine[]
  note: NoteTitle[]
  noteText: NoteText[]
  steps: StatusListRow[]
  parts: StatusListRow[]
  folded: DrawnFolded
  seen: Map<string, string[]>
}

export const NO_STATUS: DrawnStatus = {
  suggested: [],
  bar: [],
  result: [],
  head: [],
  note: [],
  noteText: [],
  steps: [],
  parts: [],
  folded: {},
  seen: new Map(),
}

/** The id a press on the session itself takes, such as Tell the agent to continue. */
export const SESSION_ID = 'session'

export { goalLineMotion, statusRowMotion }
export const suggestedMotion = (id: string) => `status-${id}`
export const barMotion = (id: string) => `goal-${id}`
export const resultMotion = (id: string) => `goal-${id}`
export const goalHeadMotion = (id: string) => `head-${id}`
export const noteMotion = (id: string) => `note-${id}`
export const noteTextMotion = (id: string) => `note-text-${id}`
/** The note's sentences, a part of their own, so a goal move holds the space they wrap to (`tab-goal-place.ts`). */
export const sentencesMotion = (id: string) => `note-sentences-${id}`
export const choiceMotion = (id: string) => `note-${id}`

const BARE_ROW = {
  kind: 'subject',
  depth: 0,
  mark: '',
  tone: null,
  isRunning: false,
  text: null,
  stall: null,
  merged: null,
  was: null,
  hasChildren: false,
  standsFor: null,
  ask: null,
} as const

const stepListRows = (step: StepRow): StatusListRow[] => [
  {
    ...BARE_ROW,
    id: step.id,
    mark: step.mark,
    tone: step.tone,
    isRunning: step.isRunning,
    name: step.name,
    text: step.text,
    prs: step.prs,
    hasChildren: step.rows.length > 0,
    step,
  },
  ...step.rows,
]

const foldRow = (fold: StepsFold): StatusListRow => ({ kind: 'work-fold', depth: 0, ...fold })

const partRow = (id: string, text: string | null): StatusListRow => ({
  kind: 'part',
  id,
  depth: 0,
  text,
  description: null,
})

const looseAskRow = ({ id, mark, tone, name, text, ask }: LooseAskRow): StatusListRow => ({
  kind: 'ask',
  id,
  depth: 0,
  mark,
  tone,
  text: name,
  ask,
  ...(text === null ? {} : { from: text }),
  branch: null,
})

const goalRows = ({ steps, done }: StepsPage): StatusListRow[] => [
  ...steps.flatMap(stepListRows),
  ...(done === null ? [] : [foldRow(done)]),
]

const partRows = ({ needsYou, notIn, other, otherPrs }: StepsPage): StatusListRow[] => [
  ...(needsYou === null
    ? []
    : [partRow('needs-you', needsYou.text), ...needsYou.asks.map(looseAskRow), ...needsYou.rows]),
  ...(notIn === null ? [] : [partRow('not-in', notIn.text), ...notIn.rows]),
  ...(other === null ? [] : [partRow('other-work', other.text), ...other.rows, ...other.folds.map(foldRow)]),
  ...(otherPrs === null ? [] : [{ ...BARE_ROW, id: 'other-prs', name: otherPrs.text, otherPrs }]),
]

/** Tell the agent to continue, and why it did not arrive. */
function continueLines(stop: StepsStop): HeadLine[] {
  const isPressOut = outOn(SESSION_ID)?.action === 'resume'
  const button: HeadLine[] = stop.canContinue ? [{ id: 'continue', isSent: stop.isContinueSent || isPressOut }] : []
  if (isPressOut) return button
  if (stop.failure !== null) return [...button, { id: 'failure', text: `Not sent: ${stop.failure}`, isError: true }]
  if (!stop.isUnconfirmed) return button

  return [...button, { id: 'failure', text: deliveryLabel('unconfirmed', CONTINUE_LABEL), isError: false }]
}

const headLines = ({ goal, summary, stop }: StepsPage): HeadLine[] => [
  ...(goal?.was ? [{ id: 'was', text: goal.was } as const] : []),
  ...(summary === null ? [] : [{ id: 'summary', text: summary } as const]),
  ...(stop === null ? [] : continueLines(stop)),
]

/**
 * Steps the Status page's lines through the row states, as `stepLists` does for the rows of the other tabs. A first
 * draw of the Status draws every line at rest.
 */
export function stepStatus(
  { statusPage, steps: page }: Pick<SessionView, 'statusPage' | 'steps'>,
  now: number,
  changed: Set<string>,
  kept: Set<string>,
): DrawnStatus {
  const last = tabState.lastStatus
  const isBarShown = isGoalBarShown(goalEditOf(tabState.ui))
  const bar = isBarShown ? (page.goal?.bar ?? null) : null
  const result = isBarShown ? (statusPage.goal?.result ?? null) : null
  const { note } = page
  const isOpen = note !== null && isNoteOpen(note, id => tabState.ui.statusUnfolded.includes(id))
  const step = <T extends { id: string }>(lines: T[], lastLines: T[] | undefined, motion: (id: string) => string) =>
    stepLines(lines, lastLines, motion, now, changed, kept)
  const steps = step(goalRows(page), last?.steps, goalLineMotion)
  const parts = step(partRows(page), last?.parts, statusRowMotion)

  const isAboveGoal = statusPage.goal !== null && statusPage.suggested.length > 0

  return {
    suggested: step(
      isAboveGoal ? [{ id: 'suggested', suggested: statusPage.suggested }] : [],
      last?.suggested,
      suggestedMotion,
    ),
    bar: step(bar === null ? [] : [{ id: 'progress', bar }], last?.bar, barMotion),
    result: step(result === null ? [] : [{ id: 'result', result }], last?.result, resultMotion),
    head: step(headLines(page), last?.head, goalHeadMotion),
    note: step(note === null ? [] : [{ id: note.id, note, isOpen }], last?.note, noteMotion),
    noteText: step(
      note !== null && isOpen
        ? [
            {
              id: note.id,
              sentences: note.sentences,
              later: note.later,
              decidedTitle: note.decidedTitle,
              decided: note.decided,
            },
          ]
        : [],
      last?.noteText,
      noteTextMotion,
    ),
    steps,
    parts,
    folded: stepFolded([...steps, ...parts], last?.folded, now, changed, kept),
    seen: seenByLine(page),
  }
}
