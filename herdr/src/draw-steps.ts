import type { SessionView } from '../../core/view/session-view'
import { goalNotes } from '../../core/view/status-goal-page'
import { looseAskKeys } from '../../core/view/steps-keys'
import type { StatusRow } from '../../core/view/status-page'
import { isNoteOpen } from '../../core/view/steps-note'
import { CONTINUED_LABEL, CONTINUE_LABEL } from '../../core/view/steps-summary'
import type { LooseAskRow, StepRow, StepsFold, StepsPage } from '../../core/view/steps-left'
import { deliveryLabel } from '../../core/view/rows'
import { STOP_ID } from './draw-stop'
import { button } from './blocks'
import type { Block, Button } from './blocks'
import { emptyStatusBlock, goalHeadBlocks, headNote, keyButtons, listBlocks, markOf, underLines } from './draw-status'
import type { StatusUi } from './draw-status'

const SENT_LABEL = `✓ ${CONTINUED_LABEL}`

type FoldsUi = Pick<StatusUi, 'isUnfolded'>
type StepsUi = FoldsUi &
  Pick<StatusUi, 'goalField' | 'choiceField'> & { canContinue: boolean; canChangeChoices: boolean }

/** What the page shows between the goal's bar and its steps: the summary with Tell the agent to continue, and the note. */
function summaryBlocks(page: StepsPage, isGoalMet: boolean, ui: StepsUi): Block[] {
  const { summary, stop, note } = page
  const label = stop?.isContinueSent ? SENT_LABEL : CONTINUE_LABEL
  const press: Button = {
    ...button(STOP_ID, label, 'primary', {
      is: 'press',
      press: { action: 'resume', id: STOP_ID },
      effects: [],
      kind: 'handoff',
    }),
    labels: [CONTINUE_LABEL, SENT_LABEL],
    outLabel: SENT_LABEL,
    isOut: stop?.isContinueSent === true,
  }
  const feedback = stop?.failure
    ? { text: `Not sent: ${stop.failure}`, tone: 'error' as const }
    : stop?.isUnconfirmed
      ? { text: deliveryLabel('unconfirmed', CONTINUE_LABEL), tone: 'muted' as const }
      : null

  const blocks: Block[] = []
  if (summary !== null) {
    const buttons = stop?.canContinue && ui.canContinue ? [press] : []
    const underText = stop ? { buttons, areButtonsUnder: true as const, pressRow: STOP_ID, feedback } : {}
    blocks.push({ ...headNote('steps summary', summary, null), isAtEdge: !isGoalMet, ...underText })
  }
  if (note !== null) {
    const isOpen = isNoteOpen(note, ui.isUnfolded)
    blocks.push({
      kind: 'since',
      id: note.id,
      title: note.title,
      isOpen,
      toggle: note.isEmpty
        ? null
        : button(`${note.id} toggle`, note.title, 'quiet', { is: 'view', change: { toggleFold: note.foldId } }),
      sentences: isOpen
        ? note.sentences.map(({ id, mark, tone, text }) => ({ id, mark: markOf(mark, tone, false), text }))
        : [],
      later: isOpen ? note.later : null,
      decidedTitle: note.decidedTitle,
      decided: isOpen
        ? note.decided.map(({ id, text, why, reply }) => ({
            id,
            text,
            why,
            buttons: keyButtons(id, reply.key && ui.canChangeChoices ? [reply.key] : []),
            field: ui.choiceField?.rowId === id ? ui.choiceField : null,
            feedback: reply.result,
          }))
        : [],
    })
  }

  return blocks
}

function stepBlocks(s: StepRow, ui: FoldsUi): Block[] {
  return [
    {
      kind: 'status',
      id: s.id,
      depth: 0,
      mark: markOf(s.mark, s.tone, s.isRunning),
      name: s.name,
      isBold: false,
      nameLevel: 'plain',
      stall: null,
      changedAwayAt: s.changedAwayAt,
      ...(s.owner ? { owner: s.owner } : {}),
      under: underLines(s.text === null ? null : { text: s.text, level: 'muted' }, null),
      buttons: [],
      ...(s.rows.length > 0 ? { tree: [{ depth: 0, is: 'down' as const }] } : {}),
    },
    ...rowsOf(s.rows, ui),
  ]
}

const rowsOf = (rows: StatusRow[], ui: FoldsUi): Block[] => listBlocks(rows, ui.isUnfolded).flat()

function foldBlocks(fold: StepsFold, ui: FoldsUi): Block[] {
  const isOpen = ui.isUnfolded(fold.id)

  return [
    { kind: 'fold', id: fold.id, depth: 0, text: fold.text, isOpen, change: { toggleFold: fold.id } },
    ...(isOpen ? rowsOf(fold.rows, ui) : []),
  ]
}

const looseAskBlock = (a: LooseAskRow): Block => ({
  kind: 'status',
  id: a.id,
  depth: 0,
  mark: markOf(a.mark, a.tone, false),
  name: a.name,
  isBold: false,
  nameLevel: 'plain',
  stall: null,
  under: underLines(a.text === null ? null : { text: a.text, level: 'muted' }, null),
  buttons: keyButtons(a.id, looseAskKeys(a)),
})

const partHead = (id: string, text: string | null): Block[] => [
  { kind: 'gap', id: `gap ${id}` },
  { kind: 'rule', id: `${id} rule`, text, ...(text === null ? {} : { isTitle: true as const }) },
]

/** The parts after the steps: what else needs the person, the finished work they lack, then the other work. */
export const partBlocks = (
  { needsYou, notIn, other }: Pick<StepsPage, 'needsYou' | 'notIn' | 'other'>,
  ui: FoldsUi,
): Block[] => [
  ...(needsYou === null
    ? []
    : [...partHead('needs you', needsYou.text), ...needsYou.asks.map(looseAskBlock), ...rowsOf(needsYou.rows, ui)]),
  ...(notIn === null ? [] : [...partHead('not in', notIn.text), ...rowsOf(notIn.rows, ui)]),
  ...(other === null
    ? []
    : [
        ...partHead('other work', other.text),
        ...rowsOf(other.rows, ui),
        ...other.folds.flatMap(f => foldBlocks(f, ui)),
      ]),
]

/** The Status tab as the look draws it, in the shared page's order. */
export function stepsBlocks(view: SessionView, ui: StepsUi): Block[] {
  const { steps: page } = view
  const parts = partBlocks(page, ui)
  const empty = parts.length === 0 ? emptyStatusBlock(view, ui.goalField) : null
  if (empty) return [empty]
  const head = goalHeadBlocks(view.statusPage, page.goal?.bar ?? null, ui.goalField, g =>
    goalNotes(g).filter(n => n.kind === 'was'),
  )
  const steps = page.steps.flatMap(s => stepBlocks(s, ui))
  const done = page.done === null ? [] : foldBlocks(page.done, ui)

  return [
    ...head,
    ...summaryBlocks(page, view.statusPage.goal?.mark != null, ui),
    ...(page.note === null && steps.length + done.length > 0 ? [{ kind: 'gap', id: 'gap steps' } as const] : []),
    ...steps,
    ...done,
    ...parts,
  ]
}
