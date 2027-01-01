import type { Draw } from './panel-draw'
import type { PressKind } from '../../types'
import type { PrAction } from '../../core/view/pr-press'
import {
  closedMarkTone,
  isWaitingRow,
  waitingCount,
  rowTitle,
  isHandedOffDone,
  settledLabel,
  treeRowMark,
} from '../../core/view/rows'
import { settledLabels } from '../../core/view/settled-state'
import { resultGlyph } from '../../core/view/timing'
import { feedbackOf, feedbackTone, markedFeedbackText, rowAgeAt, rowFeedbackText } from '../../core/view/feedback'
import { actionId } from '../../core/domain/press-labels'
import { localEffects } from '../../core/domain/help-steps'
import type { RowPress } from '../../core/domain/presses'
import { isPrPress, prPressEffect, pressRowId } from '../../core/view/pr-press'
import type { PrPress } from '../../core/view/pr-press'
import type { Effect } from '../../core/view/press-reducer'
import { unshownPressFeedback, unshownPressOut } from '../../core/view/unshown-press'
import { rowKeyPlan } from '../../core/view/action-plan'
import type { AnswerRow, PlannedKey, RowKeyPlan } from '../../core/view/action-plan'
import type { RowWait } from '../../core/view/open-row'
import type { Connector } from '../../core/view/row-parts'
import { opensLabel } from '../../core/view/marks'
import type { BannerView } from '../../core/view/banners'
import type { RowView, ResultMark, UndoLabel } from '../../core/view/rows'
import type { Feedback } from '../../core/view/feedback'
import type { HelpKey, LegendEntry } from '../../core/view/help'
import type { StatusKey } from '../../core/view/status-keys'
import type { PanelPress, PanelScreen, PanelUi, Tone } from './panel'

export const AGENT = 'omp'
/** Cells a lead and the space after it take before a led line's title. */
export const LEAD_CELLS = 3
/** The column after the cursor where a line on no tree, such as a PR's heading, starts. */
export const LEAD_AT = 3
export const STOP_ID = 'stop'

export type Button = {
  label: string
  key: string | null
  press: PanelPress
  isRecommended: boolean
  isFollowUp: boolean
  /** Try again, after a send that failed. */
  isRetry?: boolean
  kind?: PressKind
  /** Its press is out, so it draws dim and its key does nothing. */
  isOut?: boolean
  /** It holds up nothing, so it draws dim until focused. */
  isQuiet?: boolean
  /** An answer, which the question's tree draws with its note under it. Options come first in a line's buttons. */
  option?: { note: string | null }
  /** A step or result of a task, which its connector leads to. They come first in a task's buttons. */
  isResult?: boolean
}

/** What a button draws. A Status button presses nothing the host runs, so it has a face and no `press`. */
export type ButtonFace = Omit<Button, 'press'>

/**
 * Where a line sits on the tree that hangs under its group's title, as the terminal's group rows do. `mid` and
 * `last` rows draw an arm off the trunk, and the trunk runs beside a `mid` row's other lines.
 */
type TreePlace = 'mid' | 'last'

/** `dim` draws the lead as the panel's other muted marks. */
export type Lead = {
  text: string
  tone: Tone | 'dim' | null
  /** The lead is the ✓ of the row's press result, whose tint it takes. */
  isDone?: boolean
}

export type Line = {
  id: string
  /** Extra indent, for the rows under a PR. A row on a tree takes none: its arm shows where it hangs. */
  depth: number
  tree?: TreePlace
  /** The mark before the title: a row's from `treeRowMark`, or a PR's or a check's. Null draws no mark column. */
  lead: Lead | null
  title: string
  isDim: boolean
  /** The status words after a PR's title. */
  status: { text: string; tone: Tone | null; rest: string } | null
  age: number | null
  detail: string | null
  file: string | null
  feedback: { text: string; tone: Tone | null; source: Feedback | null } | null
  /**
   * Set once the row has closed and its result shows until it leaves. `markTint` is the tone its mark takes while the tint
   * lasts, or null for none.
   */
  settled: {
    label: string
    /** All the labels it can read until the row leaves, from `settledLabels`. */
    labels: string[]
    /** The mark before the label of a settled PR, whose lead is its number. */
    mark: ResultMark | null
    markTint: 'done' | null
    undo: PanelPress | null
    undoLabel: UndoLabel
    /** The button is gone, and its line stays empty while the person uses the list. */
    keepsUndoSpace: boolean
    at: number
  } | null
  buttons: Button[]
  /** Set when a question's answers may sit side by side, as `rowKeyPlan` offers it. */
  answerRow?: AnswerRow
  /** What the open row's connector leads to, or null for a line that draws none. */
  connector: Connector
  row: RowView | null
  /** Text the selected line shows under its title, as a review comment past its first line. */
  body: string | null
  /** A line the selection skips, such as a stop with no Resume. */
  isStatic: boolean
  /** Whether the line waits on the person, so a default selection may land on it. */
  isWaiting: boolean
  /** Whether the person responded to the line's row as it reads now, so a default selection passes over it. */
  hasResponse?: boolean
  /** Shows the detail when the line is not selected. */
  isDetailShown: boolean
  /** A handed-off row, drawn as its one line until the person opens it. */
  isFolded: boolean
  /** A row the person collapsed: drawn as its one line, even while selected, until they expand it. */
  isCollapsed?: boolean
  /** A PR's own line, which no look tints as new: its threads and checks get the tint. */
  isPrHead?: boolean
  /**
   * The PRs tab's own buttons, drawn on one line after the line's title, if any, with their press status after them,
   * or under them when it does not fit. Their keys work from any row of the tab.
   */
  isTabButtons: boolean
  /** A press on the line is out and the view does not show it yet, so its age reads `SENDING`, as Codex's side column does. */
  isSending?: boolean
}

/** A Status key as a button, with the letter that presses it while its target is selected. */
export const keyFace = (k: StatusKey, isSelected: boolean): ButtonFace => ({
  label: k.label,
  key: isSelected ? k.hotkey : null,
  isRecommended: false,
  isFollowUp: false,
  ...(k.emphasis === 'quiet' ? { isQuiet: true } : {}),
  ...(k.isOut ? { isOut: true } : {}),
})

export type Entry =
  /** A heading and a row with `at` draw that many cells in, as a PR's sections do under its number. */
  | { kind: 'heading'; text: string; count?: number; aside?: string; at?: number }
  /** A note stops at 3 lines. One with `isWhole`, such as an empty page's hint, is the page's content and wraps in full. */
  | { kind: 'note'; text: string; isStrong?: boolean; isPlain?: boolean; indent?: number; isWhole?: boolean }
  /** `isTrunkBeside` runs the group's trunk in the cells left of a nested row. */
  | { kind: 'row'; line: Line; at?: number; isTrunkBeside?: boolean }
  /**
   * A part of the Status page. `ids` names the Status targets whose buttons or fold it draws, one for each PR on a step,
   * and `selectedId` is the one of them the keys work on. `seen` lists the steps, work and choices a look counts as in view
   * while its first line shows.
   */
  | { kind: 'page'; ids: string[]; seen: string[]; draw: (d: Draw, selectedId: string | null) => string[] }
  | { kind: 'banner'; banner: BannerView }
  /** A key Help lists, starting at cell `at`, its keys padded to `column`. */
  | { kind: 'key'; key: HelpKey; at: number; column: number }
  /** A mark Help lists, at cell `at`, its words starting at cell `textAt`, where the keys' words start. */
  | { kind: 'legend'; entry: LegendEntry; at: number; textAt: number }

/** A lead with no text, which still takes the lead's cells, so a line's text starts where its neighbours' does. */
const BLANK_LEAD: Lead = { text: '', tone: null }

export const blankLine = (id: string): Line => ({
  id,
  depth: 0,
  lead: BLANK_LEAD,
  title: '',
  isDim: false,
  status: null,
  age: null,
  detail: null,
  file: null,
  feedback: null,
  settled: null,
  buttons: [],
  connector: null,
  row: null,
  body: null,
  isStatic: false,
  isWaiting: true,
  isDetailShown: false,
  isFolded: false,
  isTabButtons: false,
})

const feedbackToneOf = (f: Feedback): Tone | null => (feedbackTone(f) === 'error' ? 'error' : null)

function rowButtons(row: RowView, { options, results, keys, more }: RowKeyPlan): Button[] {
  const recommended = row.item?.rec
  const answers = options.map((o): Button => ({
    label: o.action.label,
    key: o.hotkey ?? null,
    press: o.action.press,
    isRecommended: o.action.press.option === recommended,
    isFollowUp: false,
    kind: o.action.kind,
    isOut: o.action.isOut,
    option: { note: o.note },
  }))

  const planned = (k: PlannedKey): Button[] => {
    if (k.slot === 'allOptions')
      return [
        {
          label: k.label,
          key: k.hotkey ?? null,
          press: { action: 'all-options', id: row.id },
          isRecommended: false,
          isFollowUp: false,
          isQuiet: true,
        },
      ]
    if (k.slot === 'retry')
      return [
        {
          label: k.label,
          key: null,
          press: k.press,
          isRecommended: false,
          isFollowUp: false,
          isRetry: true,
          kind: k.kind,
        },
      ]
    const { press } = k.action
    const key = k.hotkey ?? null

    return [
      {
        label: k.action.icon === 'open' ? opensLabel(k.action.label) : k.action.label,
        key,
        press,
        isRecommended: false,
        isFollowUp: k.slot === 'action' && k.action.isFollowUp,
        kind: k.action.kind,
        isOut: k.action.isOut,
      },
    ]
  }

  return [
    ...answers,
    ...results.flatMap(planned).map(b => ({ ...b, isResult: true })),
    ...[...keys, ...more].flatMap(planned),
  ]
}

export function prButtons(actions: PrAction[]): Button[] {
  return actions.map(a => ({
    label: a.label,
    key: a.hotkey ?? null,
    press: a.press,
    isRecommended: false,
    isFollowUp: a.isFollowUp === true,
    kind: a.kind,
    isOut: a.isOut,
  }))
}

function lineOfRow(row: RowView, isAllShown: boolean, now: number): Line {
  const plan = rowKeyPlan(row, isAllShown)
  const feedbackLabel = rowFeedbackText(row, AGENT)
  const f = row.feedback
  const state = row.state
  const undo = row.actions.find(a => a.press.action === 'undo')
  const mark = treeRowMark(row)

  return {
    ...blankLine(row.id),
    lead: { text: resultGlyph(mark, now), tone: mark.tone ?? 'dim', isDone: isHandedOffDone(row) },
    title: rowTitle(row, AGENT),
    age: rowAgeAt(f, row.at),
    detail: row.detail,
    file: row.fileName,
    feedback: feedbackLabel && f ? { text: feedbackLabel, tone: feedbackToneOf(f), source: f } : null,
    settled:
      state.is === 'settled'
        ? {
            label: settledLabel(state),
            labels: settledLabels(state),
            mark: null,
            markTint: closedMarkTone(state) === 'done' && !mark.tone ? 'done' : null,
            undo: undo ? undo.press : null,
            undoLabel: state.undoLabel,
            keepsUndoSpace: state.keepsUndoSpace === true,
            at: state.at,
          }
        : null,
    buttons: state.is === 'settled' ? [] : rowButtons(row, plan),
    ...(plan.answerRow ? { answerRow: plan.answerRow } : {}),
    connector: plan.connector,
    row,
    isWaiting: isWaitingRow(row),
    hasResponse: row.hasResponse,
    isFolded: state.is === 'handedOff',
  }
}

export type Group = {
  title: string
  rows: RowView[]
}

/** `entries`' rows hung on their group's tree, each on an arm, the last on └─. */
export function onTree(entries: Entry[]): Entry[] {
  const last = entries.findLastIndex(e => e.kind === 'row')

  return entries.map((e, n) =>
    e.kind === 'row' ? { ...e, line: { ...e.line, tree: n === last ? 'last' : 'mid' } } : e,
  )
}

/** Where a row nested under another draws, so its arm hangs from the mark of the row above it. */
const NESTED_AT = 3

/** A group's heading and rows, with the entries `under` gives nested below their row. */
export function groupEntries(
  g: Group,
  { optionsShown }: Pick<PanelUi, 'optionsShown'>,
  now: number,
  under: (row: RowView) => Entry[],
): Entry[] {
  const rows = onTree(
    g.rows.map((row): Entry => ({ kind: 'row', line: lineOfRow(row, optionsShown.includes(row.id), now) })),
  )
  const nestedIn = (row: RowView | undefined, isTrunkBeside: boolean): Entry[] =>
    onTree(row ? under(row) : []).map(e => (e.kind === 'row' ? { ...e, at: NESTED_AT, isTrunkBeside } : e))

  return [
    { kind: 'heading', text: g.title, count: waitingCount(g.rows) },
    ...rows.flatMap((e, n) => [e, ...nestedIn(g.rows[n], n < rows.length - 1)]),
  ]
}

export function pressFeedback(
  screen: PanelScreen,
  id: string,
  now: number,
  isMarkDone = false,
  { last } = { last: screen.view.lastActions[id] },
): Line['feedback'] {
  const f = feedbackOf(id, last, undefined, screen.view.turns, now)

  return f ? { text: markedFeedbackText(f, isMarkDone, AGENT), tone: feedbackToneOf(f), source: f } : null
}

export const doneAt = (f: Line['feedback']): number | null => (f?.source?.is === 'done' ? f.source.at : null)

export const linesOf = (entries: Entry[]): Line[] => entries.flatMap(e => (e.kind === 'row' ? [e.line] : []))
export const waitsOf = (lines: Line[]): RowWait[] =>
  lines.map(({ id, isWaiting, isCollapsed, hasResponse, ...line }) => ({
    id,
    isWaiting: isSelectable(line) && isWaiting,
    isCollapsed,
    hasResponse,
  }))
export const isSelectable = (line: Pick<Line, 'settled' | 'isStatic'>) => line.settled === null && !line.isStatic
/**
 * A folded line the person has not opened: it draws one line and takes only Enter. A row of the ledger stays shut while
 * the shared view collapses it, and a PR row until Enter opens it.
 */
export const isShut = (line: Line, ui: Pick<PanelUi, 'opened'>) =>
  line.isFolded && (line.row !== null ? line.isCollapsed === true : ui.opened !== line.id)

/** The button Enter presses first: the recommended answer, else Try again on a task with results, else the first. */
function defaultFocus(line: Line): number {
  const recommended = line.buttons.findIndex(b => b.isRecommended)
  const retry = line.connector === 'results' ? line.buttons.findIndex(b => b.isRetry) : -1

  return Math.max(0, recommended >= 0 ? recommended : retry)
}

export function focusOf(line: Line, ui: PanelUi): number {
  if (ui.focus?.rowId !== line.id) return defaultFocus(line)
  const { index, press } = ui.focus
  if (!press) return Math.min(index, line.buttons.length - 1)
  const kept = line.buttons.findIndex(b => JSON.stringify(b.press) === JSON.stringify(press))

  return kept >= 0 ? kept : defaultFocus(line)
}

export const pageFocus = (target: { id: string; keys: readonly unknown[] }, ui: PanelUi): number =>
  ui.focus?.rowId === target.id ? Math.min(ui.focus.index, target.keys.length - 1) : 0

const isSentPress = (p: PanelPress): p is RowPress | PrPress => p.action !== 'resume' && p.action !== 'all-options'

/** The opens, copies and reads a press on `line` runs first, which its row reads while they are under way. */
function pressEffects(screen: PanelScreen, line: Line, press: RowPress | PrPress, kind: PressKind | null): Effect[] {
  if (!isPrPress(press)) return kind === 'local' && line.row ? localEffects(line.row, press) : []
  const pr = 'ref' in press ? screen.view.prs.drawn.find(d => d.pr.ref === press.ref)?.pr : undefined
  const effect = prPressEffect(pr ?? null, press)

  return effect ? [effect] : []
}

/**
 * `line` while a press on it is out that the view does not show yet, so the key shows its press in its own draw: the
 * buttons of every press out draw out, the age reads `SENDING`, and the status reads what `unshownPressFeedback`
 * gives. A line of the PRs tab's own buttons has no age. A settled line's Undo reads `SENDING` in its age's place.
 */
export function withUnshownPress(line: Line, screen: PanelScreen, ui: PanelUi): Line {
  const outOf = (p: PanelPress | null | undefined) => {
    if (!p || !isSentPress(p)) return null
    return unshownPressOut(ui.pressesOut, screen.view, pressRowId(p), actionId(p))
  }
  if (line.settled) return outOf(line.settled.undo) ? { ...line, isSending: true } : line
  const pressId = Math.max(...line.buttons.map(b => outOf(b.press)?.pressId ?? -Infinity))
  const pressed = line.buttons.find(b => outOf(b.press)?.pressId === pressId)
  const out = outOf(pressed?.press)
  if (!pressed || !out || !isSentPress(pressed.press))
    return line.row?.feedback?.is === 'sending' ? { ...line, isSending: true } : line
  const kind = pressed.kind ?? null
  const effects = pressEffects(screen, line, pressed.press, kind)
  const f = pressed.kind === undefined ? null : unshownPressFeedback(kind, effects, out.at)

  return {
    ...line,
    buttons: line.buttons.map(b => (outOf(b.press) ? { ...b, isOut: true } : b)),
    isSending: !line.isTabButtons,
    ...(f ? { feedback: { text: markedFeedbackText(f, false, AGENT), tone: feedbackToneOf(f), source: f } } : {}),
  }
}
