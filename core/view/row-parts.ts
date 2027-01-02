import { CHILD_GAP_PT, CONTROL_GAP_PT, INSIDE_GAP_PT, ITEM_GAP_PT, LIST_GAP_PT } from './layout'
import type { RowView } from './rows'

/**
 * The parts an open question, task or finding row draws, top to bottom, each one block of lines.
 * - `title`: the title's line, with its age.
 * - `titleStatus`: the status the Herdr look draws on its own lines under the title. The terminal and desktop looks draw
 *   a failed send there, and any other status in the title's line, where the Codex tab and omp draw every one.
 * - `command`: the command the agent's own dialog asks about.
 * - `holdsUp`, `context`: the Holds up line, and why the agent asked or where its dialog is answered. On a page of several
 *   sessions, `holdsUp` is the line `core/view/scoped-from.ts` ends with where the row came from.
 * - `detail`, `file`: a finding's detail, or a question's points in a look with no page for them, and a finding's file.
 * - `answer`, `note`: one answer's button, stacked, and the note under it.
 * - `answers`, `reason`: the answers side by side on one line, and the recommendation's reason under them. A task's steps
 *   and results are `answers` too, which wrap.
 * - `status`: the status lines above the buttons, such as a hand-off's note.
 * - `buttons`: the row's other buttons, with its follow-ups, which wrap with them as one line.
 * - `field`: the reply field with its Send and Cancel, in place of the buttons.
 * - `result`: a press's status under the buttons that were pressed.
 * - `copy`: the Codex tab's box to copy from when the clipboard failed.
 * A PR row's lines under its title, such as a comment and its reply, are `prText`, and the line of a settled row's
 * Cancel or Undo, under its result, is `undo`, which starts where `core/view/response.ts:resultWordsPt` says. An answer
 * that Herdr draws as plain text on a line of its own is an `answerLine`, as `core/view/row-controls.ts` places it.
 * `rowParts` lists none of these.
 */
export const ROW_PARTS = [
  'title',
  'titleStatus',
  'command',
  'holdsUp',
  'context',
  'detail',
  'file',
  'answer',
  'note',
  'answers',
  'reason',
  'status',
  'buttons',
  'field',
  'result',
  'copy',
] as const

export type RowPart = (typeof ROW_PARTS)[number] | 'prText' | 'answerLine'
/** A part that draws under another: any but the title, and a settled row's `undo`. */
export type LowerPart = Exclude<RowPart, 'title'> | 'undo'

/**
 * The parts of an open row that draw at the supporting text level of `core/view/tones.ts`: a dialog's command, the
 * Holds up line, why the agent asked, a finding's detail, and each answer's note or the recommendation's reason. A PR
 * row's lines take their own colors, and the other lines under the title draw muted.
 */
const SUPPORTING_PARTS: readonly RowPart[] = ['command', 'holdsUp', 'context', 'detail', 'note', 'reason']

/** Whether `part` draws at the supporting text level, a step brighter than muted. */
export const isSupportingPart = (part: RowPart): boolean => SUPPORTING_PARTS.includes(part)

/** The title and the text that explains it, which share the row's left edge. */
const TITLE_LEVEL_PARTS: readonly RowPart[] = [
  'title',
  'titleStatus',
  'command',
  'holdsUp',
  'context',
  'detail',
  'file',
  'prText',
]

/**
 * What an open row's connector, the line from its text down to its buttons, leads to: a question's `answers`, or a task's
 * steps and `results`. Null for a row with nothing to pick from, which draws no connector.
 */
export type Connector = 'answers' | 'results' | null

/** The connector of a row that shows `optionCount` answers or results. Every look and every kind of row asks here. */
export const connectorOf = (type: RowView['type'], optionCount: number): Connector =>
  optionCount === 0 ? null : type === 'task' ? 'results' : 'answers'

/**
 * Whether `part` sits one step in from the row's title: what a connector leads to, and the lines that go with it. On a
 * row with no connector every part starts at the title's edge. Each look draws the step with `openRowColumns` or
 * `openRowCells` in `core/view/layout.ts`.
 */
export const isSteppedIn = (part: RowPart, connector: Connector): boolean =>
  connector !== null && !TITLE_LEVEL_PARTS.includes(part)

/**
 * The steps of the scale a gap between two parts takes. `inside` and `list` join two parts into one group, as a title
 * and the line under it, or an answer and its note. `child`, `control` and `item` sit between groups. Every step inside
 * a group is smaller than every step between groups, so space shows what belongs together.
 */
export const GROUP_STEPS = { inside: INSIDE_GAP_PT, list: LIST_GAP_PT } as const
const BETWEEN_STEPS = { child: CHILD_GAP_PT, control: CONTROL_GAP_PT, item: ITEM_GAP_PT } as const
type GapStep = keyof typeof GROUP_STEPS | keyof typeof BETWEEN_STEPS

const STEP_PT: Record<GapStep, number> = { ...GROUP_STEPS, ...BETWEEN_STEPS }

/**
 * The gap between two parts: its step, which Herdr, the Codex tab and desktop draw, and the blank rows the docked
 * terminal draws. omp and the inline terminal draw no blank row inside a row.
 */
type PartGap = { step: GapStep; rows: 0 | 1 }

const TITLE_PARTS: readonly RowPart[] = ['title', 'titleStatus']

const gap = (step: GapStep, rows: 0 | 1 = 0): PartGap => ({ step, rows })

/** A line of buttons that wrapped sits this far under the line before it, each line on its own branch of the connector. */
const WRAPPED_LINE = gap('control')

/** A line of text under the title is the title's own detail. */
const UNDER_TITLE = gap('inside')
/**
 * The status, the buttons and the field sit a control's step under the parts above them. The docked terminal puts a
 * blank row there, since a row is the smallest space it can draw and the buttons would otherwise run into the text.
 */
const UNDER_TEXT = gap('control', 1)

/** The gap above each part, given the part above it. The title is always first, so nothing sits above it. */
const GAP_ABOVE: Record<LowerPart, (above: RowPart) => PartGap> = {
  titleStatus: () => UNDER_TITLE,
  command: above => (TITLE_PARTS.includes(above) ? UNDER_TITLE : gap('child')),
  holdsUp: () => UNDER_TITLE,
  context: above => (TITLE_PARTS.includes(above) ? UNDER_TITLE : gap('child')),
  detail: () => gap('list'),
  prText: () => UNDER_TITLE,
  file: above => (above === 'detail' ? gap('list') : UNDER_TITLE),
  answer: above =>
    TITLE_PARTS.includes(above) ? gap('control') : above === 'answer' || above === 'note' ? gap('item') : gap('child'),
  note: () => gap('list'),
  answers: above => (above === 'answers' ? WRAPPED_LINE : TITLE_PARTS.includes(above) ? gap('control') : gap('child')),
  answerLine: above => gap(above === 'answerLine' ? 'list' : 'control'),
  reason: above => gap(above === 'buttons' || above === 'answerLine' ? 'control' : 'list'),
  status: () => UNDER_TEXT,
  buttons: above => (above === 'buttons' ? WRAPPED_LINE : above === 'status' ? gap('list') : UNDER_TEXT),
  field: above => (above === 'status' ? gap('list') : UNDER_TEXT),
  result: () => gap('list'),
  copy: () => gap('control'),
  undo: () => gap('list'),
}

/** The gap between two neighboring parts, `above` drawn directly over `below`. */
export function partGap(above: RowPart, below: LowerPart): PartGap {
  return GAP_ABOVE[below](above)
}

/** The points Herdr, the Codex tab and desktop draw between two neighboring parts: the step of their gap. */
export function partPt(above: RowPart, below: LowerPart): number {
  return STEP_PT[partGap(above, below).step]
}

/** The blank rows between two neighboring parts in a look drawn in whole rows: none but in the docked terminal. */
export function partRows(above: RowPart, below: LowerPart, isDocked: boolean): number {
  return isDocked ? partGap(above, below).rows : 0
}

/**
 * The most lines a collapsed row's title takes in every look before it is cut with an ellipsis. Its status is never
 * cut: it follows the title when the title and the whole status fit on one line, and otherwise takes lines of its own
 * under the title.
 */
export const COLLAPSED_TITLE_LINES = 2

/** How a row draws its answers: stacked, each with or without its note, or side by side, with or without a reason. */
export type AnswersForm = { is: 'stacked'; hasNotes: boolean[] } | { is: 'side by side'; hasReason: boolean }

/** What a look shows of an open row beyond its view: the parts that come from its presses, its field and its form. */
type ShownParts = {
  answers: AnswersForm | null
  hasTitleStatus: boolean
  hasStatus: boolean
  hasButtons: boolean
  isTyping: boolean
  hasResult: boolean
  hasCopy: boolean
}

/** The line under an open row's title. A Holds up line goes with the answer, and a PR row's line stays. */
export const openNoteLine = (view: Pick<RowView, 'type' | 'state' | 'noteLine'>): string | null =>
  view.type === 'pr' || view.state.is === 'open' ? view.noteLine : null

/** The parts an open row draws, in order. Every look draws a row's parts in this order, each `partGap` apart. */
export function rowParts(
  view: Pick<RowView, 'commandLine' | 'noteLine' | 'contextLine' | 'pointLines' | 'detail' | 'fileName'>,
  shown: ShownParts,
): RowPart[] {
  const { answers } = shown
  const answerParts: RowPart[] =
    answers === null
      ? []
      : answers.is === 'side by side'
        ? ['answers', ...(answers.hasReason ? (['reason'] as const) : [])]
        : answers.hasNotes.flatMap((hasNote): RowPart[] => (hasNote ? ['answer', 'note'] : ['answer']))
  const has = (part: RowPart, isShown: unknown): RowPart[] => (isShown ? [part] : [])

  return [
    'title',
    ...has('titleStatus', shown.hasTitleStatus),
    ...has('command', view.commandLine),
    ...has('holdsUp', view.noteLine),
    ...has('context', view.contextLine),
    ...has('detail', view.detail ?? view.pointLines),
    ...has('file', view.fileName),
    ...answerParts,
    ...has('status', shown.hasStatus),
    ...has('buttons', shown.hasButtons && !shown.isTyping),
    ...has('field', shown.isTyping),
    ...has('result', shown.hasResult),
    ...has('copy', shown.hasCopy),
  ]
}

/** Each part after the first with the part above it, as `partGap` takes them. */
export function partPairs(parts: RowPart[]): [RowPart, Exclude<RowPart, 'title'>][] {
  return parts.slice(1).map((p, n) => [parts[n]!, p as Exclude<RowPart, 'title'>])
}
