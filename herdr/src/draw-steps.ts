import { cancelReply } from '../../core/view/choice-reply'
import type { ChoiceReply } from '../../core/view/choice-reply'
import { isDecidedOpen } from '../../core/view/decided-line'
import type { DecidedChoice, DecidedLine } from '../../core/view/decided-line'
import { ITEM_GAP_PT } from '../../core/view/layout'
import type { SessionView } from '../../core/view/session-view'
import { goalNotes } from '../../core/view/status-goal-page'
import { looseAskKeys } from '../../core/view/steps-keys'
import type { StatusRow } from '../../core/view/status-page'
import { isNoteOpen } from '../../core/view/steps-note'
import { CONTINUED_LABEL, CONTINUE_LABEL } from '../../core/view/steps-summary'
import type { LooseAskRow, StepRow, StepsPage, StepsParts } from '../../core/view/steps-left'
import type { StepsFold } from '../../core/view/steps-other'
import { deliveryLabel } from '../../core/view/rows'
import { STOP_ID } from './draw-stop'
import { button } from './blocks'
import type { Block, Button, StatusLine } from './blocks'
import { emptyStatusBlock, goalHeadBlocks, headNote, keyButtons, listBlocks, markOf, underLines } from './draw-status'
import type { ListUi, StatusUi } from './draw-status'
import { resultBlock } from './result-block'
import { otherPrsBlocks, withPrs } from './draw-status-pr'
import { suggestedBlocks } from './draw-suggested'

const SENT_LABEL = `✓ ${CONTINUED_LABEL}`

type StepsUi = ListUi &
  Pick<StatusUi, 'goalField' | 'goalDraft' | 'choiceField'> & {
    canContinue: boolean
    canChangeChoices: boolean
    /** Whether the list of projects follows an empty Status. */
    isOverList: boolean
  }

/** The button of an open choice, which `reply` may keep only the space of. An endless time has Cancel fade as it goes. */
function choiceButtons(id: string, { key, keepsKeySpace }: ChoiceReply): Button[] {
  if (keepsKeySpace) return keyButtons(id, [cancelReply(id)]).map(b => ({ ...b, runsOutAt: Infinity, isSpent: true }))
  const isCancel = key?.press.action === 'undo'

  return keyButtons(id, key ? [key] : []).map(b => (isCancel ? { ...b, runsOutAt: Infinity } : b))
}

/** A choice the agent made alone, and while it is open what is under it. */
function choiceBlocks(
  { id, foldId, text, why, reply, isOpenAtFirst }: DecidedChoice,
  isAtEdge: boolean,
  ui: StepsUi,
): Block[] {
  const isOpen = isDecidedOpen({ foldId, isOpenAtFirst }, ui.isUnfolded)
  const line: Block = {
    kind: 'choice',
    id: `line ${id}`,
    choiceId: id,
    title: text,
    isOpen,
    change: { toggleFold: foldId },
    isAtEdge,
  }
  if (!isOpen) return [line]

  return [
    line,
    {
      kind: 'choice-reason',
      id,
      why,
      buttons: ui.canChangeChoices ? choiceButtons(id, reply) : [],
      field: ui.choiceField?.rowId === id ? ui.choiceField : null,
      feedback: reply.result,
      isAtEdge,
    },
  ]
}

/** The line that counts the choices the agent made alone, and while it is open the choices. */
function decidedBlocks(line: DecidedLine, isAtEdge: boolean, ui: StepsUi): Block[] {
  const isOpen = isDecidedOpen(line, ui.isUnfolded)

  return [
    {
      kind: 'fold',
      id: line.id,
      depth: 0,
      text: line.text,
      isOpen,
      change: { toggleFold: line.foldId },
      gapAbove: ITEM_GAP_PT,
      isAtEdge,
    },
    ...(isOpen ? line.choices.flatMap(c => choiceBlocks(c, isAtEdge, ui)) : []),
  ]
}

/** What the page shows between the goal's bar and its steps: the summary with Tell the agent to continue, the choices the agent made alone, and the note. */
function summaryBlocks(page: StepsPage, ui: StepsUi): Block[] {
  const { summary, stop, decided, note } = page
  const isAtText = page.headingsAt === 'text'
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
    blocks.push({ ...headNote('steps summary', summary, null), isAtEdge: !isAtText, ...underText })
  }
  if (decided !== null) blocks.push(...decidedBlocks(decided, !isAtText, ui))
  if (note !== null) {
    const isOpen = isNoteOpen(note, ui.isUnfolded)
    blocks.push({
      kind: 'since',
      id: note.id,
      title: note.title,
      isAtText,
      isOpen,
      toggle: note.isEmpty
        ? null
        : button(`${note.id} toggle`, note.title, 'quiet', { is: 'view', change: { toggleFold: note.foldId } }),
      sentences: isOpen
        ? note.sentences.map(({ id, mark, tone, text }) => ({ id, mark: markOf(mark, tone, false), text }))
        : [],
      later: isOpen ? note.later : null,
    })
  }

  return blocks
}

function stepBlocks(s: StepRow, ui: ListUi): Block[] {
  const line: StatusLine = {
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
    under: [],
    buttons: [],
    ...(s.rows.length > 0 ? { tree: [{ depth: 0, is: 'down' as const }] } : {}),
  }
  const text = s.text === null ? null : { text: s.text, level: 'muted' as const }

  return [...withPrs(line, text, s.prs, ui.effectsOf), ...rowsOf(s.rows, ui)]
}

const rowsOf = (rows: StatusRow[], ui: ListUi): Block[] => listBlocks(rows, ui).flat()

function foldBlocks(fold: StepsFold, ui: ListUi): Block[] {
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

const partHead = (id: string, text: string | null, { headingsAt }: Pick<StepsParts, 'headingsAt'>): Block[] => [
  { kind: 'gap', id: `gap ${id}` },
  {
    kind: 'rule',
    id: `${id} rule`,
    text,
    ...(text === null ? {} : { isTitle: true as const }),
    ...(headingsAt === 'text' ? { isAtText: true as const } : {}),
  },
]

/** The parts after the steps: what else needs the person, the finished work they lack, then the other work. */
export function partBlocks(parts: StepsParts, ui: ListUi): Block[] {
  const { needsYou, notIn, other } = parts

  return [
    ...(needsYou === null
      ? []
      : [
          ...partHead('needs you', needsYou.text, parts),
          ...needsYou.asks.map(looseAskBlock),
          ...rowsOf(needsYou.rows, ui),
        ]),
    ...(notIn === null ? [] : [...partHead('not in', notIn.text, parts), ...rowsOf(notIn.rows, ui)]),
    ...(other === null
      ? []
      : [
          ...partHead('other work', other.text, parts),
          ...rowsOf(other.rows, ui),
          ...other.folds.flatMap(f => foldBlocks(f, ui)),
        ]),
  ]
}

/** The Status tab as the look draws it, in the shared page's order. */
export function stepsBlocks(view: SessionView, ui: StepsUi): Block[] {
  const { steps: page } = view
  const parts = partBlocks(page, ui)
  const empty = parts.length === 0 ? emptyStatusBlock(view, ui.goalField, ui.isOverList) : null
  if (empty) return [empty]
  const suggested = suggestedBlocks(view.statusPage, ui)
  const isSuggesting = suggested.length > 0
  const goalBlocks = goalHeadBlocks(view.statusPage, page.goal?.bar ?? null, isSuggesting ? null : ui.goalField, g =>
    goalNotes(g).filter(n => n.kind === 'was'),
  )
  const result = view.statusPage.goal?.result ?? null
  const isGoalShown = !isSuggesting || view.statusPage.goal !== null
  const steps = page.steps.flatMap(s => stepBlocks(s, ui))
  const done = page.done === null ? [] : foldBlocks(page.done, ui)

  return [
    ...suggested,
    ...(isGoalShown ? goalBlocks : []),
    ...(result === null || ui.goalField !== null ? [] : [resultBlock(result)]),
    ...summaryBlocks(page, ui),
    ...(page.note === null && steps.length + done.length > 0 ? [{ kind: 'gap', id: 'gap steps' } as const] : []),
    ...steps,
    ...done,
    ...parts,
    ...(page.otherPrs ? otherPrsBlocks(page.otherPrs, ui.effectsOf) : []),
  ]
}
