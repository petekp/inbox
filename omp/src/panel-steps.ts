import { cellWidth } from '../../core/domain/text'
import { stepClock, steppedTitleTint } from '../../core/view/arrivals'
import { resumeOf } from '../../core/view/banners'
import type { PrLine } from '../../core/view/pr-line'
import { prParts } from '../../core/view/pr-line-parts'
import { leastNameRoom } from '../../core/view/steps-owner'
import { CHOICE_FIELD } from '../../core/view/choice-reply'
import { deliveryLabel, ROW_COPY } from '../../core/view/rows'
import { STATUS_TEXT_LINES } from '../../core/view/status-page'
import type { StatusRow } from '../../core/view/status-page'
import { goalEditOf } from '../../core/view/status-keys'
import { CONTINUE_KEYS_ID, looseAskKeys } from '../../core/view/steps-keys'
import type { LooseAskRow, StepRow, StepsPage } from '../../core/view/steps-left'
import type { StepsFold } from '../../core/view/steps-other'
import { isNoteOpen } from '../../core/view/steps-note'
import type { NoteChoice, StepsNote } from '../../core/view/steps-note'
import { seenByLine } from '../../core/view/steps-rows'
import { CONTINUED_LABEL, CONTINUE_LABEL } from '../../core/view/steps-summary'
import type { StepsStop } from '../../core/view/steps-summary'
import { faceLines, feedbackPaint, paintMark } from './panel-draw'
import type { Draw } from './panel-draw'
import { goalEntries } from './panel-goal'
import type { Entry } from './panel-lines'
import {
  sentenceLines,
  drawPageRow,
  foldLine,
  PAGE_MARK_AT,
  PAGE_TEXT_AT,
  pageButtonLines,
  pageLine,
  partHeading,
  withTree,
} from './panel-page'
import { statusFieldLines } from './panel-status-field'
import { suggestedEntries } from './panel-suggested'
import { numberCell, numberCells, otherPrsLines, prPartLines, withEnd } from './panel-pr-line'
import { indented, indentedWithReason, pageText, visibleLength } from './panel-text'
import type { PanelScreen, PanelUi } from './panel'

const BLANK: Entry = { kind: 'note', text: '' }

const entry = (id: string | null, draw: (d: Draw, isSelected: boolean) => string[]): Entry => ({
  kind: 'page',
  ids: id === null ? [] : [id],
  seen: [],
  draw: (d, selectedId) => draw(d, selectedId !== null),
})

/** Lines that draw `prs`, each a target of its own, beside the row's own `id` when it has buttons. */
const prEntry = (
  id: string | null,
  prs: readonly PrLine[],
  draw: (d: Draw, selectedId: string | null) => string[],
  seen: string[] = [],
): Entry => ({ kind: 'page', ids: [...(id === null ? [] : [id]), ...prs.map(pr => pr.id)], seen, draw })

/** The Status page's lines in the shared order: the goal, the summary and note, the steps, then what else there is. */
export function stepsEntries(screen: PanelScreen, ui: PanelUi): Entry[] {
  const { steps: page, statusPage } = screen.view
  const seen = seenByLine(page)
  const isUnfolded = (id: string) => ui.statusUnfolded.includes(id)
  const rowEntries = (rows: StatusRow[]): Entry[] =>
    rows.map(r =>
      prEntry(r.id, r.kind === 'subject' ? (r.prs ?? []) : [], (d, at) => drawPageRow(r, d, at), seen.get(r.id)),
    )
  const foldEntries = (fold: StepsFold): Entry[] => {
    const isOpen = isUnfolded(fold.id)
    const line = entry(fold.id, (d, isSelected) =>
      foldLine(d, fold.text, { isOpen, isSelected, at: PAGE_TEXT_AT, paint: d.style.dim }),
    )

    return [line, ...(isOpen ? rowEntries(fold.rows) : [])]
  }
  const steps = page.steps.flatMap((step, at): Entry[] => [
    at === 0 ? BLANK : gapUnder(page.steps[at - 1]),
    prEntry(null, step.prs, (d, selectedId) => stepLines(step, d, selectedId), seen.get(step.id)),
    ...rowEntries(step.rows),
  ])
  const suggested = suggestedEntries(statusPage, ui)
  const isSuggesting = suggested.length > 0
  const goalBlock = goalEntries(statusPage, page.goal?.bar ?? null, isSuggesting ? null : goalEditOf(ui))
  const goal = isSuggesting ? (statusPage.goal === null ? [] : [BLANK, ...goalBlock]) : goalBlock
  const { otherPrs } = page
  const lastStep = page.steps.at(-1)
  const headingsAt = headingsColumn(page)
  const done = page.done === null ? [] : [lastStep ? gapUnder(lastStep) : BLANK, ...foldEntries(page.done)]

  return [
    ...suggested,
    ...goal,
    ...summaryEntries(screen, ui),
    ...(page.note === null ? [] : [BLANK, ...noteEntries(page.note, isNoteOpen(page.note, isUnfolded), headingsAt)]),
    ...steps,
    ...done,
    ...(page.needsYou === null
      ? []
      : [
          partEntry(page.needsYou.text, headingsAt),
          ...page.needsYou.asks.map(looseAskEntry),
          ...rowEntries(page.needsYou.rows),
        ]),
    ...(page.notIn === null ? [] : [partEntry(page.notIn.text, headingsAt), ...rowEntries(page.notIn.rows)]),
    ...(page.other === null
      ? []
      : [
          partEntry(page.other.text, headingsAt),
          ...rowEntries(page.other.rows),
          ...page.other.folds.flatMap(foldEntries),
        ]),
    ...(otherPrs === null
      ? []
      : [BLANK, prEntry(null, otherPrs.prs, (d, selectedId) => otherPrsLines(otherPrs, PAGE_TEXT_AT, d, selectedId))]),
  ]
}

/** A blank line under a step that draws more than its name line. */
const gapUnder = (above: StepRow | undefined): Entry =>
  entry(null, d => {
    const isTall = above !== undefined && (above.rows.length > 0 || stepLines(above, d, null).length > 1)

    return isTall ? [''] : []
  })

const partEntry = (text: string | null, at: number): Entry =>
  entry(null, d => ['', partHeading(text, d.width, d.style, at, text !== null)])

/** The cell where the page's headings, its note and its summary start. */
const headingsColumn = ({ headingsAt }: StepsPage) => (headingsAt === 'text' ? PAGE_TEXT_AT : PAGE_MARK_AT)

function summaryEntries(screen: PanelScreen, ui: PanelUi): Entry[] {
  const page = screen.view.steps
  const { summary, stop } = page
  const at = headingsColumn(page)
  const out: Entry[] = []
  if (summary !== null) out.push(entry(null, d => indented(summary, at, d.width, Infinity, t => t)))
  if (stop === null) return out
  const isPressedHere = ui.resuming?.stopAt === stop.at
  const isSent = stop.isContinueSent || isPressedHere
  if (stop.canContinue) out.push(continueEntry(isSent, at))
  const failure = isPressedHere ? null : continueFailure(screen, ui, stop)
  if (failure)
    out.push(
      entry(null, d =>
        indented(failure.text, at, d.width, STATUS_TEXT_LINES, t =>
          failure.isError ? d.style.tone('error', t) : d.style.dim(t),
        ),
      ),
    )

  return out
}

/** Out, the button keeps the cells its key took, so its label does not move. */
function continueEntry(isSent: boolean, at: number): Entry {
  return entry(CONTINUE_KEYS_ID, (d, isSelected) => {
    const face = {
      label: isSent ? `✓ ${CONTINUED_LABEL}` : CONTINUE_LABEL,
      key: isSent ? ' ' : isSelected ? 'c' : null,
      isRecommended: false,
      isFollowUp: false,
      isOut: isSent,
    }

    return faceLines([face], isSelected && !isSent ? 0 : -1, at - 1, d.width, d.style)
  })
}

/** Why Tell the agent to continue did not arrive: the panel could not save it, or the host says what became of it. */
function continueFailure(screen: PanelScreen, ui: PanelUi, stop: StepsStop): { text: string; isError: boolean } | null {
  const unsaved = ui.resumeFailure?.stopAt === stop.at ? ui.resumeFailure : null
  const { pressedAt } = resumeOf(stop, screen.view.lastActions, screen.view.turns.turnsStarted, screen.sent)
  const isUnsavedLatest = unsaved !== null && !stop.isContinueSent && (pressedAt === null || unsaved.at > pressedAt)
  if (isUnsavedLatest) return { text: unsaved.text, isError: true }
  if (stop.failure !== null) return { text: `Not sent: ${stop.failure}`, isError: true }

  return stop.isUnconfirmed ? { text: deliveryLabel('unconfirmed', CONTINUE_LABEL), isError: false } : null
}

/** The note about the person's absence, its title at column `column`. */
function noteEntries(note: StepsNote, isOpen: boolean, column: number): Entry[] {
  const title = entry(note.id, (d, isSelected) => {
    const { width, style: s } = d
    const muted = (text: string) => indented(text, column, width, STATUS_TEXT_LINES, s.dim)
    if (note.isEmpty) return muted(note.title)
    const head = foldLine(d, note.title, { isOpen, isSelected, at: column, paint: t => t })
    const decidedHead =
      note.decided.length === 0
        ? []
        : [
            ...(note.sentences.length === 0 ? [] : ['']),
            ...(note.decidedTitle === null ? [] : muted(note.decidedTitle)),
          ]
    const later = note.later === null ? [] : muted(note.later)
    const body = isOpen ? [...note.sentences.flatMap(x => sentenceLines(x, d, column)), ...later, ...decidedHead] : []

    return [...head, ...body]
  })

  return [
    title,
    ...(isOpen ? note.decided.flatMap((c, at) => [...(at === 0 ? [] : [BLANK]), choiceEntry(c, column)]) : []),
  ]
}

/** A choice and its reason, then what became of the person's reply to it, then Change this or the field it opened. */
function choiceEntry(choice: NoteChoice, column: number): Entry {
  const { id, reply } = choice
  const target = { id, keys: reply.key ? [reply.key] : [] }

  return entry(id, (d, isSelected) => {
    const { width, ui, style: s } = d
    const result = reply.result
      ? indented(
          reply.result.text,
          column,
          width,
          Infinity,
          reply.result.tone === 'error' ? feedbackPaint('error', s) : s.dim,
        )
      : []
    const field = { id, placeholder: CHOICE_FIELD.placeholder, submit: ROW_COPY.send }
    const under = ui.typing === id ? statusFieldLines(field, column, d) : pageButtonLines(target, d, isSelected, column)

    return [...indentedWithReason(choice, column, width, s), ...result, ...under]
  })
}

/**
 * A step's name, with whom it waits on and its PR's number at the right end of its first line, then where it and its PRs
 * stand.
 */
function stepLines(step: StepRow, d: Draw, selectedId: string | null): string[] {
  const { width, now, ui, style: s } = d
  const { owner } = step
  const { number, lines: parts } = prParts(step.text, step.prs)
  const endCells = number === null ? 1 : numberCells(number)
  const full = Math.max(1, width - PAGE_TEXT_AT - endCells)
  const beside = owner ? full - cellWidth(owner.text) - 2 : full
  const isOwnerBeside = beside >= leastNameRoom(step.name, cellWidth)
  const clock = stepClock(new Map(Object.entries(ui.closedSeen)), step)
  const share = steppedTitleTint(clock, now)
  const paintName = (t: string) => (share > 0 ? s.tint('key', share, t) : t)
  const [first = '', ...rest] = pageText(step.name, isOwnerBeside ? beside : full, STATUS_TEXT_LINES, paintName)
  const paintOwner = (text: string) => (owner?.tone ? s.tone(owner.tone, text) : s.dim(text))
  const head = `${' '.repeat(PAGE_MARK_AT)}${paintMark(step, now, s)} ${first}`
  const ownerEnd = owner && isOwnerBeside ? paintOwner(owner.text) : ''
  const numberEnd = number === null ? ' ' : numberCell(number, d, selectedId)
  const end = { text: `${ownerEnd}${numberEnd}`, cells: visibleLength(ownerEnd) + endCells }
  const hasEnd = ownerEnd !== '' || number !== null
  const lines = [
    hasEnd ? withEnd({ text: head, cells: visibleLength(head) }, end, width) : head,
    ...[...rest, ...(owner && !isOwnerBeside ? [paintOwner(owner.text)] : [])].map(l => ' '.repeat(PAGE_TEXT_AT) + l),
    ...prPartLines(parts, step.prs, PAGE_TEXT_AT, d, selectedId),
  ]

  return step.rows.length > 0 ? withTree(lines, PAGE_MARK_AT, null, '│', s) : lines
}

/** An ask that holds up no step, with its View button. */
function looseAskEntry(ask: LooseAskRow): Entry {
  const target = { id: ask.id, keys: looseAskKeys(ask) }

  return entry(ask.id, (d, isSelected) => [
    ...pageLine(d, PAGE_MARK_AT, paintMark({ ...ask, isRunning: false }, d.now, d.style), ask.name, t => t, {
      text: ask.text,
    }),
    ...pageButtonLines(target, d, isSelected, PAGE_TEXT_AT),
  ])
}
