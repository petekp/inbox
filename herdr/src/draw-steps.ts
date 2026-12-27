import type { SessionView } from '../../core/view/session-view'
import { goalNotes } from '../../core/view/status-goal-page'
import { statusKeyPlan } from '../../core/view/status-keys'
import type { StatusRow } from '../../core/view/status-page'
import { isNoteOpen, WHAT_CHANGED_TEXT } from '../../core/view/steps-note'
import { CONTINUED_LABEL, CONTINUE_LABEL } from '../../core/view/steps-summary'
import type { LooseAskRow, StepRow, StepsFold, StepsPage } from '../../core/view/steps-left'
import { deliveryLabel } from '../../core/view/rows'
import { STOP_ID } from './draw-stop'
import { button } from './blocks'
import type { Block, Button } from './blocks'
import { emptyStatusBlock, goalHeadBlocks, headNote, keyButtons, listBlocks, markOf, underLines } from './draw-status'
import type { StatusUi } from './draw-status'

type FoldsUi = Pick<StatusUi, 'isUnfolded'>
type StepsUi = FoldsUi & Pick<StatusUi, 'goalField'> & { canContinue: boolean }

/** What the page shows between the goal's bar and its steps: the summary with Tell the agent to continue, and the note. */
function summaryBlocks(page: StepsPage, isGoalMet: boolean, ui: StepsUi): Block[] {
  const { summary, stop, note } = page
  const label = stop?.isContinueSent ? `✓ ${CONTINUED_LABEL}` : CONTINUE_LABEL
  const press: Button = {
    ...button(STOP_ID, label, 'primary', {
      is: 'press',
      press: { action: 'resume', id: STOP_ID },
      effects: [],
      kind: 'handoff',
    }),
    labels: [CONTINUE_LABEL, `✓ ${CONTINUED_LABEL}`],
    isOut: stop?.isContinueSent === true,
  }
  const failure = stop?.failure
    ? `Not sent: ${stop.failure}`
    : stop?.isUnconfirmed
      ? deliveryLabel('unconfirmed', CONTINUE_LABEL)
      : null

  const blocks: Block[] = []
  if (summary !== null) {
    const buttons = stop?.canContinue && ui.canContinue ? { buttons: [press], areButtonsUnder: true as const } : {}
    blocks.push({ ...headNote('steps summary', summary, null), isAtEdge: !isGoalMet, ...buttons })
  }
  if (failure !== null) blocks.push(headNote('steps failure', failure, stop?.failure ? 'error' : 'muted'))
  if (note !== null) {
    const isOpen = isNoteOpen(note, ui.isUnfolded)
    blocks.push({
      kind: 'since',
      id: note.id,
      title: note.title,
      isOpen,
      toggle: button(`${note.id} toggle`, note.title, 'quiet', { is: 'view', change: { toggleFold: note.foldId } }),
      parts: isOpen ? [{ label: WHAT_CHANGED_TEXT, text: note.changed }] : [],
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
  buttons: keyButtons(
    a.id,
    statusKeyPlan({
      kind: 'ask',
      id: a.id,
      depth: 0,
      mark: a.mark,
      tone: a.tone,
      text: a.name,
      ask: a.ask,
      branch: null,
    }),
  ),
})

const partHead = (id: string, text: string | null): Block[] => [
  { kind: 'gap', id: `gap ${id}` },
  { kind: 'rule', id: `${id} rule`, text, ...(text === null ? {} : { isTitle: true as const }) },
]

/** The parts after the steps: what else needs the person, then the other work. */
export const partBlocks = ({ needsYou, other }: Pick<StepsPage, 'needsYou' | 'other'>, ui: FoldsUi): Block[] => [
  ...(needsYou === null
    ? []
    : [...partHead('needs you', needsYou.text), ...needsYou.asks.map(looseAskBlock), ...rowsOf(needsYou.rows, ui)]),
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
