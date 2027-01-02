import type { PressKind, Tab } from '../../types'
import type { NoticeBanner } from './notice-banner'
import type { Feedback } from '../../core/view/feedback'
import type { Effect } from '../../core/view/press-reducer'
import type { PrPress } from '../../core/view/pr-press'
import type { RowPress } from '../../core/domain/presses'
import type { NamedSession } from '../../core/domain/named-session'
import type { SessionKey } from '../../core/domain/session-tree'
import type { ActionEmphasis, SessionKey as SessionButton } from '../../core/view/rows'
import type { StatusStall } from '../../core/view/status-page'
import type { StepOwner } from '../../core/view/steps-owner'
import type { NameLevel, StatusAskRow, TextLevel } from '../../core/view/status-page-parts'
import type { EmptyTab, EmptyText } from '../../core/view/empty-tab'
import type { ShownTab } from '../../core/view/tabs'
import type { RowFrom } from '../../core/view/scoped-from'
import type { RowPart } from '../../core/view/row-parts'
import type { ControlRole } from '../../core/view/row-controls'
import { withWholeFlags } from '../../core/domain/text'
import type { LineBlock, NoteBlock } from './note-block'
import type { PointsEvent } from '../../core/view/ui-controller-types'
import type { GoalBlock, ProjectBlock, ProjectIcon, WorkBlock } from './project-block'
import type { ChoiceLine, ChoiceReason } from './choice-block'
import type { AddedLines, DroppedLines } from './body-lines'
import type { ResultBlock } from './result-block'
import type { SinceBlock } from './since-block'
import type { PressLine } from './press-line'
import type { PrNumber } from './pr-number'
import type { StyledWord } from './styled-words'

/**
 * A color the paint maps onto Herdr's theme. The first ten are the shared tones of `core/view/tones.ts`, so a tone means
 * the same thing in every look, and done means what it does in Herdr's sidebar.
 */
export type Tone =
  | 'needsYou'
  | 'issue'
  | 'findings'
  | 'tasks'
  | 'prs'
  | 'done'
  | 'success'
  | 'opportunity'
  | 'working'
  | 'error'
  | 'notice'
  | 'warning'
  | 'muted'
  | null

export type Mark = { text: string; tone: Tone; isRunning: boolean }

/** A change to what the look shows, which no host sees: an unfold, a row put off for later, opening a tab at a row, or Help. */
export type ViewChange =
  | { showOptions: readonly OptionsShown[] }
  | { putOff: string }
  | { toggleFold: string }
  | { showRow: { tab: Tab; id: string } }

/** Whether the part of a row named `id` shows, which its buttons fold and open: a row's id, or its `reasonsId`. */
export type OptionsShown = { id: string; isShown: boolean }

/**
 * What a button does. `press` goes to the host in a press file. `effects` are what the press opens, copies or
 * refreshes, which the look shows as under way, and runs itself when each one is an open or a copy. `kind` is the
 * kind of the plan action the button draws, or null for a press that no plan action makes. `type` opens the
 * row's field with `text` in it and `hint` as its placeholder, `send` sends the field's words, and `leave` closes the field, dropping its draft
 * when `isDiscard`. `focusTerminal` gives focus to the terminal of the session the look shows.
 * `goToAsk` takes the person to the session a row names. `copy` puts `text` on the
 * clipboard, and the banner of session `id` shows how that went. `points` changes the page of a question's points, or opens it on
 * the page of `session`, for a row drawn on another page.
 */
export type Does =
  | { is: 'view'; change: ViewChange }
  | { is: 'press'; press: RowPress | PrPress; effects: Effect[]; kind: PressKind | null }
  | { is: 'type'; rowId: string; text: string; hint: string }
  | { is: 'send'; rowId: string }
  | { is: 'leave'; rowId: string; isDiscard: boolean }
  | { is: 'points'; event: PointsEvent; session?: SessionKey }
  | { is: 'focusTerminal' }
  | { is: 'goToAsk'; to: NamedSession }
  | { is: 'copy'; id: string; text: string; name: string }
  | { is: 'nothing' }

/** A button a shared plan lists, as the look draws it. `hotkey` presses it while its row is selected. */
export type Button = {
  id: string
  label: string
  emphasis: ActionEmphasis
  isOut: boolean
  /** What the button reads while its press is out, for one that says at once what the press did. */
  outLabel?: string
  hotkey: string | null
  does: Does
  /** A follow-up, which a row draws in one group after its other buttons, so the group wraps to the next line as a unit. */
  isFollowUp?: boolean
  /** What it does for the person, which says where its row puts it (`controlLines`). */
  role?: ControlRole
  /** It waits behind "Something else", where no line of its row draws it. */
  isFolded?: true
  /** A step that opens something, whose label a ↗ follows. */
  isOpening?: true
  /**
   * When the time this button offers runs out, as Undo's does. It draws the time left as a fill that empties. Infinity
   * draws none, for a Cancel that has no end.
   */
  runsOutAt?: number
  /** An Undo or Cancel that no longer works. It takes no press and fades out, then its space shuts (`UndoLeft`). */
  isSpent?: true
  /**
   * Every label the button shows, as Resume and Resuming…. It keeps the width of the widest, so a press that changes
   * its label does not move what is around it.
   */
  labels?: string[]
  /** What ends a label of one line. A narrow line cuts `label` before it. */
  labelEnd?: string
}

export const button = (
  id: string,
  label: string,
  emphasis: ActionEmphasis,
  does: Does = { is: 'nothing' },
  hotkey: string | null = null,
): Button => ({ id, label, emphasis, isOut: false, hotkey, does })

export const GO_THERE = 'Go there'

/** All's name in the bar of a page under it. */
export const LEVEL_ALL = 'All'

/** Go there, when a plan gives its `sessionKey`, as the first button of the row or line `id`. */
export const sessionButtons = (id: string, key: SessionButton | null): Button[] =>
  key
    ? [
        button(
          `${id} session`,
          GO_THERE,
          key.emphasis,
          key.to ? { is: 'goToAsk', to: key.to } : { is: 'focusTerminal' },
        ),
      ]
    : []

/** The field a row or the goal draws while the person types in it, with its Send or Save, and Cancel or Discard. */
export type Field = { rowId: string; buttons: Button[] }

/** The line of a row that quotes the command its agent asks to run, which holds no Markdown. */
export const commandLine = (command: string): BodyLine => ({
  part: 'command',
  text: withWholeFlags(command),
  tone: 'muted',
})

export type BodyLine = {
  part: BodyPart
  lead?: string
  text: string
  /** `text` as the words of its inline Markdown, which the line draws in place of `text`. */
  words?: StyledWord[]
  tone: Tone
  /** The line draws the row's buttons of these ids, and the one of `endId` at its right end, in place of text. */
  optionIds?: string[]
  endId?: string
  /** On the line under an open row's title: what it says first, and where the row came from. */
  from?: RowFrom & { lead: string | null }
}

/** The parts of a row the look draws as lines under its title. A PR row's lines are its `prText`. */
type BodyPart = Extract<
  RowPart,
  'command' | 'holdsUp' | 'context' | 'detail' | 'prText' | 'file' | 'answerLine' | 'buttons' | 'reason'
>

export type RowBlock = {
  kind: 'row'
  id: string
  /**
   * How many steps in its mark sits. A PR's rows stay at 0: their marks hang at the edge under its title.
   */
  depth: number
  /** The nesting connectors beside the row, as a Status line's `tree`. */
  tree?: TreeStroke[]
  mark: Mark | null
  /** On an empty tab, the icon of the project it waits in, in the mark's place. */
  icon?: ProjectIcon
  gapAbove?: number
  /** A dismissed PR's form: no mark column, so its title, lines and buttons start where the open PR's title does. */
  isAtEdge?: true
  title: string
  age: string | null
  /** A settled row's: its age keeps its room beside the title and does not show, so the title is cut to one width in every form. */
  isAgeHidden?: true
  /** The line under its title, such as the step it holds up on All, or its session. */
  source?: string
  /** Where an open row came from, at the end of its `source`. */
  from?: RowFrom
  /** The session a scoped row comes from, whose page enter and its `source` open. */
  opens?: SessionKey
  /** Whether `source` names no session, so a press on it is a press on the row. */
  isPlainSource?: true
  /** Whether its title shows whole while the row is not open, where the page has the person decide without opening it. */
  isTitleWhole?: true
  /**
   * The row's press status, with the press result it reads when it has one. `aged` is its
   * words and the time its age counts from, for a status that ends with its age, as a PR row's does.
   */
  feedback: (PressLine & { source: Feedback | null; pendingReply?: string }) | null
  /**
   * Shown once the row has closed, until it folds. `labelMark` is an icon before the label, in a row that draws none before
   * its title. `markTint` is the tone its mark takes until it fades, or null for a
   * mark that takes none, as a dismissed row's. `keepsUndoSpace` as `SettledState` says. With `asked`, the label takes
   * the title's line, and `asked` follows it there, or nothing when the label already says it.
   */
  settled: {
    label: string
    labelMark?: string
    markTint: 'done' | null
    at: number
    keepsUndoSpace: boolean
    asked?: string | null
  } | null
  isDim: boolean
  /** Whether the person can select it to see its body and buttons. */
  isSelectable: boolean
  isSelected: boolean
  /** The person collapsed it, so it draws closed while selected. */
  isCollapsed?: true
  /**
   * The row's lines under its title, each tagged with the part of the row it draws, which places it `partGap` under the
   * part above. `lead` is an answer's name, drawn in the foreground color before `text`, which takes `tone`.
   */
  body: BodyLine[]
  buttons: Button[]
  /** The open reply field, in place of the row's last line of buttons, or null. */
  field: Field | null
  /** An open row's stopped warning, from `stoppedWarningOf`, drawn above its answers, else above its buttons. */
  warning?: string
  /**
   * The line the row had above its buttons, kept while a press puts its status under them, and when its hold let go,
   * while it leaves. See `holdLinesAbove`.
   */
  heldLine?: Omit<PressLine, 'aged'> & { isHidden: boolean; leftAt?: number }
  /** When the status the row draws after its title, above any buttons, came, while its box still opens to hold it. */
  lineCameAt?: number
  /** The status that came took the place of a status of another kind, so its box moves from that line's height. */
  isLineAgain?: true
  /** The status that came did so in the space of a line that faded out, so it starts hidden while it measures. */
  isLineSwapped?: true
  /** The status waits while the line it takes the place of, drawn as `heldLine`, fades out. */
  isLineWaiting?: true
  /** The lines the open row added to its body, as "Something else" does, and when, while their box still opens. */
  addedLines?: AddedLines
  /** The lines the open row dropped from its body, while they fade out and their box shuts. */
  droppedLines?: DroppedLines
  /** Draws the status under the buttons, where the shared rule puts it above them. See `holdLinesAbove`. */
  isStatusHeldUnder?: true
}

/** A row drawn open, with its title wrapped and its panel under it. */
export const isOpenRow = (r: RowBlock): boolean => r.isSelected && !r.isCollapsed

const isSelectableRow = (b: Block): b is RowBlock => b.kind === 'row' && b.isSelectable

const isPressableWork = (b: Block): b is WorkBlock => b.kind === 'work' && (b.opens !== null || b.toggle !== null)

/** Whether `j` and `k` stop on the block: a row, or a project or session on one line on All. */
export const isKeyStop = (b: Block): b is RowBlock | WorkBlock => isPressableWork(b) || isSelectableRow(b)

/** The id of the block the look shows as selected, or null. */
export const selectedIn = (blocks: readonly Block[]): string | null =>
  blocks.find(b => 'isSelected' in b && b.isSelected)?.id ?? null

/** Whether a row's title line gives the person's answer in place of its title. */
export const isAnswerLine = (b: Block | undefined): boolean => b?.kind === 'row' && b.settled?.asked !== undefined

export const isSettledRow = (b: Block | undefined): boolean => b?.kind === 'row' && b.settled !== null

/**
 * A stroke of a nesting connector beside a Status block, in the column under the marks of rows at `depth`. `down` runs
 * from under the block's own mark to its end. `mid` runs the block's whole height with an arm to its mark, and `last`
 * runs down to that arm and ends there. `past` runs the whole height with no arm.
 */
export type TreeStroke = { depth: number; is: 'down' | 'mid' | 'last' | 'past' }

/** A line of the Status page: a step, a subject or a child. */
export type StatusLine = {
  kind: 'status'
  id: string
  depth: number
  mark: Mark | null
  name: string
  isBold: boolean
  /**
   * The name's level: muted for a child, a plain line or a step that was dropped, faint once its row is
   * done (✓), else plain.
   */
  nameLevel: NameLevel
  /** The name's color where it takes a tone in place of its level: an ask's words, in the tone of its kind, or a failure's. */
  nameTone?: StatusAskRow['tone'] | 'error'
  /** A step's `changedAwayAt`, whose name takes the blue of what just changed for a moment. */
  changedAwayAt?: number | null
  /** `isPhrase` lets it wrap at its spaces, as a PR's state does. */
  stall: { text: string; tone: StatusStall['tone']; isPhrase?: true } | null
  /** Whom the step waits on, at the line's right end, or under the name where both do not fit. */
  owner?: StepOwner
  /**
   * A Help line's words, in the column that starts after `HELP_COLUMN`. The left column holds the line's key, in `name`, or
   * its mark, or nothing for the version line. Such a line has nothing under it.
   */
  does?: string
  /**
   * The ids of the Help lines that share this one's left column, its own included. They move their words under their
   * keys together, so their words always start at one x.
   */
  helpColumn?: string[]
  opens?: SessionKey
  /** Lines under the name, each at its text level: where it stands and what it merged. */
  under: { text: string; level: TextLevel; isError?: true }[]
  /** The Prev line under those. */
  was?: string | null
  buttons: Button[]
  tree?: TreeStroke[]
  /** In a Status list, the space from the line above, from `statusGaps`. */
  gapAbove?: number
  /** The PRs whose numbers end its first line. */
  numbers?: PrNumber[]
  /** One of several PRs of the line above, which it belongs to. */
  isUnderName?: true
}

/** A PR's title line and the line under it: its number and title, where it stands, and its buttons. */
export type PrBlock = {
  kind: 'pr'
  id: string
  number: string
  title: string
  /** Null while the PR reads ready from a view that is not fresh: `shownReadiness`. */
  status: { text: string; tone: Tone } | null
  unlisted: string[]
  error: string | null
  /** The stopped warning above its buttons, from `prStoppedWarningOf`, or null. */
  warning: string | null
  buttons: Button[]
  feedback: PressLine | null
}

/**
 * What an empty tab draws under its text, centred: Refresh PRs's line, or the goal's buttons and its field. `id` is the
 * row the presses belong to, whose line a press out reads in `feedback`.
 */
type EmptyUnderParts = {
  id: string
  text: string | null
  buttons: Button[]
  feedback: PressLine | null
  field: Field | null
}

/**
 * A tab's empty state from `emptyTab`, as the one block that draws it, with its `under` drawn as `parts`, in the
 * middle of the list, or with `isOverList` in the middle of the part of it above the projects.
 */
export function emptyBlock(
  tab: ShownTab,
  empty: EmptyTab,
  parts: EmptyUnderParts | null = null,
  isOverList = false,
): Block {
  return {
    kind: 'empty',
    id: `empty ${tab}`,
    empty: { title: empty.title, hint: empty.hint },
    titleMark: empty.titleMark,
    titleEnd: empty.titleEnd,
    ...(isOverList ? { isOverList: true as const } : {}),
    under: parts,
  }
}

export type Block =
  /**
   * A group's title with its count, or with `isLabel` a quiet label over a part, such as the goal's, ruled to its
   * buttons. A label's `mark` hangs in the mark column, and the label takes the mark's tone.
   */
  | {
      kind: 'heading'
      id: string
      text: string
      count: number | null
      mark: Mark | null
      buttons: Button[]
      isLabel: boolean
      /** A label a narrow pane cuts with an ellipsis, so its buttons stay on its line, as a session group's does. */
      isNameCut?: boolean
      /** The session a label names, whose page the whole line opens. */
      opens?: SessionKey
      /** Muted monospace text at the heading's right end, such as Help's inbox version. */
      aside?: string
      /** A press's result at the heading's right end, each part in its tone, as Resume all's "✓ Resumed 2 · 1 failed". */
      result?: readonly { text: string; tone: Tone }[]
    }
  /**
   * What a tab shows when it has nothing in it: the text `emptyTab` gives, then its `under`, drawn. It sits in the
   * middle of the list.
   */
  | {
      kind: 'empty'
      id: string
      empty: EmptyText
      titleMark: EmptyTab['titleMark']
      titleEnd: string
      /** Whether the list of projects follows, so it takes only a part of the list's height. */
      isOverList?: true
      under: EmptyUnderParts | null
    }
  | RowBlock
  | StatusLine
  | PrBlock
  | LineBlock
  /** Status work behind one line, as "3 done", which the person opens and shuts. It starts at the text column. */
  | {
      kind: 'fold'
      id: string
      depth: number
      text: string
      isOpen: boolean
      change: ViewChange
      gapAbove?: number
      /** Starts at the panel's edge. */
      isAtEdge?: boolean
      /** In the foreground color, as another suggested goal is. */
      isPlain?: true
    }
  | NoteBlock
  | SinceBlock
  | ChoiceLine
  | ChoiceReason
  | ResultBlock
  | ProjectBlock
  | GoalBlock
  | WorkBlock
  /**
   * The goal's field while the person types a goal, in place of the goal's text: at the panel's edge, or at the text
   * column under a met goal's label.
   */
  | { kind: 'field'; id: string; field: Field; isAtEdge: boolean }
  /**
   * A rule between two groups or two PRs, or with `text`, the label of the Status part that follows, such as Later. With
   * `isTitle`, the label is the head's title, in the foreground color and semibold. With `isAtText`, it starts at the
   * text column, as the headings under a met goal do.
   */
  | { kind: 'rule'; id: string; text: string | null; isTitle?: true; isAtText?: true }
  /** A section's space above the block after it. */
  | { kind: 'gap'; id: string }
  /** A muted line at the edge that names the blocks under it, as Other PRs. */
  | { kind: 'caption'; id: string; text: string }
  /**
   * A message in the list, as the PRs tab's GitHub notice, with its buttons at its end. `after` is muted text after the
   * lead, as the stop's age. `cause` names what a text with a passing time says. `areButtonsUnder` draws the buttons
   * under the text, for a long step.
   */
  | {
      kind: 'banner'
      id: string
      banner: NoticeBanner
      after?: string
      cause?: string
      areButtonsUnder?: true
      buttons: Button[]
      feedback: PressLine | null
    }
