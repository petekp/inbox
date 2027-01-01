import { CHOICE_FIELD } from '../../core/view/choice-reply'
import type { StatusTone } from '../../core/view/help'
import { goalKeyPlan, isPrLinePress, statusKeyPlan, GOAL_FIELD, GOAL_KEYS_ID } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import { isGoalBarShown } from '../../core/view/goal-bar'
import type { GoalBar } from '../../core/view/goal-bar'
import { GOAL_HEADING, NO_GOAL_TEXT } from '../../core/view/status-goal-page'
import type { GoalBlock, GoalNote } from '../../core/view/status-goal-page'
import { WAS_PREFIX } from '../../core/view/status-page'
import { mergedLine, nameLevelOf, textLevelOf, WAS_LEVEL } from '../../core/view/status-page-parts'
import type { StatusPage, StatusRow } from '../../core/view/status-page'
import { statusGaps } from '../../core/view/status-gaps'
import { cellWidth } from '../../core/domain/text'
import { button, emptyBlock } from './blocks'
import { emptyTab } from '../../core/view/empty-tab'
import type { SessionView } from '../../core/view/session-view'
import type { Draft } from '../../types'
import type { Block, Button, Does, Field, Mark, StatusLine, Tone } from './blocks'
import { withPrs } from './draw-status-pr'
import type { PrEffectsOf } from './draw-status-pr'

/** The most cells a merged line holds before it cuts its names: three lines of the pane at its usual width. */
const MERGED_CELLS = 150

const toneOf = (t: StatusTone): Tone => t ?? 'muted'

export const markOf = (mark: string, tone: StatusTone, isRunning: boolean): Mark => ({
  text: mark,
  tone: toneOf(tone),
  isRunning,
})

function doesOf(k: StatusKey): Does {
  const p = k.press
  if (p.action === 'show-row') return { is: 'view', change: { showRow: { tab: p.tab, id: p.id } } }
  if (p.action === 'toggle-fold') return { is: 'view', change: { toggleFold: p.foldId } }
  if (p.action === 'type-goal') return { is: 'type', rowId: GOAL_KEYS_ID, text: p.text, hint: GOAL_FIELD.placeholder }
  if (p.action === 'type-choice') return { is: 'type', rowId: p.id, text: '', hint: CHOICE_FIELD.placeholder }
  if (p.action === 'undo') return { is: 'press', press: { action: 'undo', id: p.id }, effects: [], kind: k.kind }
  const isDrawnElsewhere = isPrLinePress(p) || p.action === 'open-result'
  if (isDrawnElsewhere) return { is: 'nothing' }
  if (p.action === 'start-goal') return { is: 'press', press: { ...p, id: GOAL_KEYS_ID }, effects: [], kind: k.kind }

  return { is: 'press', press: { action: p.action, id: GOAL_KEYS_ID }, effects: [], kind: k.kind }
}

/** The buttons of a Status target, in its plan's order. The Status page selects no row, so its keys press nothing. */
export function keyButtons(id: string, keys: StatusKey[]): Button[] {
  return keys.map((k, n) => button(`${id} ${n}`, k.label, k.emphasis, doesOf(k)))
}

type UnderLine = StatusLine['under'][number]

/** The lines under a Status name: where it stands at its level, then the merged line, muted. */
export function underLines(text: UnderLine | null, merged: string | null): UnderLine[] {
  const muted = (t: string | null): UnderLine[] => (t === null ? [] : [{ text: t, level: 'muted' }])

  return [...(text ? [text] : []), ...muted(merged ? mergedLine(merged, t => cellWidth(t) <= MERGED_CELLS) : null)]
}

const wasLine = (was: string | null): string | null => (was ? `${WAS_PREFIX}${was}` : null)

/** What the rows of a Status list are drawn from besides the rows. */
export type ListUi = Pick<StatusUi, 'isUnfolded' | 'effectsOf'>

function rowBlocks(row: StatusRow, { isUnfolded, effectsOf }: ListUi): Block[] {
  if (row.kind === 'subject')
    return withPrs(
      {
        kind: 'status',
        id: row.id,
        depth: row.depth,
        mark: markOf(row.mark, row.tone, row.isRunning),
        name: row.name,
        isBold: false,
        nameLevel: nameLevelOf(row, 'plain'),
        stall: row.stall,
        under: underLines(null, row.merged),
        was: wasLine(row.was),
        buttons: keyButtons(row.id, statusKeyPlan(row)),
        ...(row.hasChildren ? { tree: [{ depth: row.depth, is: 'down' as const }] } : {}),
      },
      row.text ? { text: row.text, level: textLevelOf(row) } : null,
      row.prs ?? [],
      effectsOf,
    )
  if (row.kind === 'ask' || row.kind === 'link')
    return [
      {
        kind: 'status',
        id: row.id,
        depth: row.depth,
        mark: row.mark ? { text: row.mark, tone: row.tone, isRunning: false } : null,
        name: row.text,
        isBold: false,
        ...(row.kind === 'ask' ? { nameLevel: 'plain', nameTone: row.tone } : { nameLevel: 'muted' }),
        stall: row.kind === 'link' && row.state ? { ...row.state, isPhrase: true } : null,
        under: row.kind === 'ask' && row.from ? [{ text: row.from, level: 'muted' }] : [],
        buttons: keyButtons(row.id, statusKeyPlan(row)),
        ...(row.branch ? { tree: [{ depth: row.depth - 1, is: row.branch }] } : {}),
      },
    ]
  if (row.kind === 'child')
    return [
      {
        kind: 'status',
        id: row.id,
        depth: row.depth,
        mark: markOf(row.mark, row.tone, row.isRunning),
        name: row.name,
        isBold: false,
        nameLevel: nameLevelOf(row, 'muted'),
        stall: null,
        under: underLines(row.text ? { text: row.text, level: textLevelOf(row) } : null, null),
        buttons: [],
        ...(row.branch ? { tree: [{ depth: row.depth - 1, is: row.branch }] } : {}),
      },
    ]
  if (row.kind === 'more')
    return [
      {
        ...note(row.id, row.text, 'muted'),
        depth: row.depth,
        ...(row.branch ? { tree: [{ depth: row.depth - 1, is: row.branch }] } : {}),
      },
    ]
  if (row.kind === 'part')
    return [
      { kind: 'gap', id: `gap ${row.id}` },
      { kind: 'rule', id: row.id, text: row.text, ...(row.text ? { isTitle: true as const } : {}) },
      ...(row.description ? [{ ...note(`${row.id} description`, row.description, 'muted'), isAtEdge: true }] : []),
    ]
  if (row.kind === 'work-fold')
    return [
      {
        kind: 'fold',
        id: row.id,
        depth: row.depth,
        text: row.text,
        isOpen: isUnfolded(row.id),
        change: { toggleFold: row.id },
      },
    ]

  return [
    {
      kind: 'status',
      id: row.id,
      depth: row.depth,
      mark: markOf(row.mark, row.tone, false),
      name: row.text,
      isBold: false,
      nameLevel: nameLevelOf(row, 'muted'),
      stall: null,
      under: [],
      buttons: [],
    },
  ]
}

/** A Status row's first block with the space above it. A part's blocks never take one: `statusGaps` sets none there. */
const withGap = (b: Block, gap: number | null | undefined): Block =>
  gap != null && (b.kind === 'status' || b.kind === 'note' || b.kind === 'fold') ? { ...b, gapAbove: gap } : b

/** Each row's blocks, the first carrying the space `statusGaps` sets above the row. */
export function listBlocks(rows: StatusRow[], ui: ListUi): Block[][] {
  const gaps = statusGaps(rows)

  return rows.map((r, n) => rowBlocks(r, ui).map((b, k) => (k === 0 ? withGap(b, gaps[n]) : b)))
}

const note = (id: string, text: string, tone: Tone): Extract<Block, { kind: 'note' }> => ({
  kind: 'note',
  id,
  text,
  tone,
  isHead: false,
  isAtEdge: false,
  isStrong: false,
  depth: 0,
})

/** A line of the page's head, at the panel's edge, with no padding above or below. */
export const headNote = (id: string, text: string, tone: Tone): Extract<Block, { kind: 'note' }> => ({
  ...note(id, text, tone),
  isHead: true,
  isAtEdge: true,
})

/** The head's title: the goal, or what the session is for. */
export const headTitle = (id: string, text: string): Extract<Block, { kind: 'note' }> => ({
  ...note(id, text, null),
  isHead: true,
  isAtEdge: true,
  isStrong: true,
})

/** What the Status page draws besides the shared page: the folds the person opened or shut, what a PR press runs first, and the goal's open field. */
export type StatusUi = {
  isUnfolded: (id: string) => boolean
  effectsOf: PrEffectsOf
  goalField: Field | null
  /** The first words of the open goal field, or null while it is shut. */
  goalDraft: Pick<Draft, 'seed'> | null
  /** The field open on a choice the agent made alone, or null. */
  choiceField: Field | null
}

/** The goal's heading with its buttons, its text or its open field, its progress bar and the lines `notesOf` gives. */
export function goalHeadBlocks(
  page: StatusPage,
  goalBar: GoalBar | null,
  goalField: Field | null,
  notesOf: (g: GoalBlock) => GoalNote[],
): Block[] {
  const g = page.goal
  const heading: Block = {
    kind: 'heading',
    id: 'goal heading',
    text: g?.label ?? GOAL_HEADING,
    count: null,
    mark: g?.mark ? { text: g.mark.mark, tone: 'success', isRunning: false } : null,
    buttons: keyButtons(GOAL_KEYS_ID, goalKeyPlan(page)),
    isLabel: true,
  }
  const field: Block[] = goalField
    ? [{ kind: 'field', id: 'goal field', field: goalField, isAtEdge: g?.mark == null }]
    : []
  if (g === null) return [heading, ...(goalField ? field : [headNote('goal text', NO_GOAL_TEXT, 'muted')])]
  /** A met goal's lines start at the text column, under its heading's label. */
  const atText = (b: Block): Block => (g.mark && b.kind === 'note' ? { ...b, isAtEdge: false } : b)
  const bar =
    goalBar && isGoalBarShown(goalField ? 'typing' : null)
      ? [{ ...headNote('goal progress', goalBar.label, 'muted'), bar: goalBar }]
      : []
  const notes = notesOf(g).map(n =>
    n.kind === 'was'
      ? { ...headNote('goal was', `${WAS_PREFIX}${n.text}`, 'muted'), level: WAS_LEVEL }
      : headNote('goal now', n.text, 'muted'),
  )
  const lines = goalField ? [...field, ...bar] : [headTitle('goal text', g.text), ...bar, ...notes].map(atText)

  return [heading, ...lines]
}

/** What an empty Status shows, with Set a goal, or null while it has something to draw. */
export function emptyStatusBlock(view: SessionView, goalField: Field | null, isOverList: boolean): Block | null {
  const empty = emptyTab(view, { tab: 'overview', isGoalFieldOpen: goalField !== null })
  if (!empty) return null
  const setGoal = empty.under?.is === 'set-goal' ? empty.under : null
  const parts = setGoal && {
    id: GOAL_KEYS_ID,
    text: null,
    buttons: setGoal.isFieldOpen ? [] : keyButtons(GOAL_KEYS_ID, setGoal.keys),
    feedback: null,
    field: setGoal.isFieldOpen ? goalField : null,
  }

  return emptyBlock('overview', empty, parts, isOverList)
}
