import type { PrPress } from './pr-press'
import type { RowPress } from '../domain/presses'
import type { Precondition } from '../domain/preconditions'
import type { ShownTab } from './tabs'
import type { Holds } from './timing'
import { SETTLED_MS } from './timing'
import type { HostFacts, InputKind, LookConfig, PointSpot, Tab, UiCursor, UiState } from '../../types'

export type { HostFacts, InputKind, LookConfig, PressOut, UiCursor, UiState } from '../../types'

/** How long the demo's stand-in agent takes to answer a press, in every look that runs the demo. */
export const DEMO_REPLY_MS = SETTLED_MS

/** How long a collapse the person made waits for the view to show it, for a host that does not save collapses. */
export const COLLAPSE_WAIT_MS = 30_000

/** How many other sessions' states a host keeps, besides the one it shows. */
export const MAX_KEPT_UI = 20

export const ROW_TAB_IDS: readonly Tab[] = ['needsYou', 'findings', 'prs']

/** The fields of a press's outcome the controller reads. The host keeps the copy line and the Done wake. */
export type SettledOutcome = {
  error: string | null
  note: 'stale' | null
  isUnconfirmed: boolean
  isRowFailed?: boolean
  isDemoSent?: boolean
  /** The person made another press on its row since, which shows how the row ended. */
  isMadeAgain?: boolean
}

/**
 * What the person does on the page of a question's points, which shows one at a time. `name` is a point's, or null to
 * close the open field, which keeps its words. An OK pressed again is taken back. An OK and a finished comment move to
 * the next point without an answer.
 */
export type PointsEvent =
  | { type: 'open-points'; id: string }
  | { type: 'leave-points' }
  | { type: 'point-show'; name: string }
  | { type: 'point-flip'; isBefore: boolean }
  | { type: 'point-ok'; name: string }
  /** `spot` is the place on the point's picture that the comment is about, else the place it had. */
  | { type: 'point-field'; name: string | null; spot?: PointSpot }
  | { type: 'point-spot'; name: string; spot: PointSpot }
  | { type: 'point-comment'; text: string }
  | { type: 'point-comment-done' }

export type UiEvent =
  | PointsEvent
  /** `leftAt` is since when the person could not see a look that never heard itself close. */
  | { type: 'opened'; leftAt?: number }
  | { type: 'closed' }
  | { type: 'reset' }
  | { type: 'demo'; isShown: boolean }
  | { type: 'read'; host: HostFacts }
  | { type: 'visible'; isVisible: boolean }
  | { type: 'show-tab'; tab: ShownTab }
  | { type: 'show-help'; isShown: boolean }
  | { type: 'show-row'; tab: Tab; id: string; by: InputKind }
  | { type: 'select'; tab: ShownTab; id: string | null; by: InputKind }
  | { type: 'step'; by: 1 | -1; ids: string[] }
  | { type: 'title-press'; id: string; by: InputKind }
  | { type: 'collapse'; id: string; isCollapsed: boolean }
  | { type: 'status-fold'; id: string; isOpen: boolean | null }
  /** `isShown` is null to turn the fold the other way. */
  | { type: 'show-options'; id: string; isShown?: boolean | null }
  | { type: 'put-off'; id: string; by: InputKind }
  | { type: 'fold-all'; isOpening: boolean | null }
  | { type: 'open-field'; id: string; seed?: string }
  | { type: 'edit-draft'; id: string; text: string }
  | { type: 'close-field'; id: string; isDiscard: boolean }
  | { type: 'press'; press: RowPress | PrPress; by: InputKind }
  | { type: 'undo-key' }
  | { type: 'press-settled'; pressId: number; outcome: SettledOutcome }
  | { type: 'list-input' }
  | { type: 'note-pointer'; isOnNote: boolean }
  /** The choices the agent made alone whose own lines are in view, as `choicesInView` says when they changed. */
  | { type: 'choices-in-view'; ids: string[] }
  | { type: 'tick' }

export type UiCommand =
  | { kind: 'press'; pressId: number; press: RowPress | PrPress; holds: Holds; when: Precondition[] }
  | { kind: 'save-collapse'; id: string; isCollapsed: boolean }
  /** The choices the agent made alone whose own lines showed long enough to count as seen once the look ends. */
  | { kind: 'choices-listed'; ids: string[] }
  | { kind: 'read' }
  | { kind: 'focus-field'; id: string }
  /** `isOpening` when the person opened the row where it stands, so it moves only as far as it needs to show in full. */
  | { kind: 'reveal'; tab: Tab; id: string; closedId: string | null; isOpening?: boolean }
  /** `startsOver` when the look made the move, so the tab opens at its top rather than where the person left it. */
  | { kind: 'tab-shown'; tab: ShownTab; startsOver: boolean }
  | { kind: 'demo-reply'; pressId: number }

export type UiStep = { ui: UiState; commands: UiCommand[] }

export const NO_UI_CURSOR: UiCursor = { id: null, index: -1, guard: null }

const NO_FACTS: HostFacts = { isFetchingPrs: false, hasAsksBlocker: false, lastTypedMessageAt: null }

export function freshUi(config: LookConfig, tab: ShownTab = 'needsYou'): UiState {
  return {
    config,
    host: NO_FACTS,
    tab,
    isHelpShown: false,
    shownSince: null,
    timesAway: [],
    isVisible: true,
    isOpening: false,
    opensOnAsks: false,
    leftAt: null,
    rowsSeen: {},
    heldArrivals: {},
    newRows: {},
    closedSeen: {},
    pendingResults: [],
    selection: { needsYou: NO_UI_CURSOR, findings: NO_UI_CURSOR, prs: NO_UI_CURSOR },
    statusSelection: null,
    waitingSeen: {},
    heldClose: {},
    restoring: null,
    collapses: {},
    handOffOpened: null,
    repliedOn: null,
    statusUnfolded: [],
    optionsShown: [],
    typing: null,
    pointsPage: null,
    drafts: {},
    discarded: {},
    beforeDemo: null,
    pressesOut: {},
    nextPressId: 1,
    sentReplies: {},
    notes: {},
    errors: {},
    notice: null,
    listInput: null,
    undoSeen: {},
    demoReplies: [],
  }
}

export const withCommands = (ui: UiState, ...commands: UiCommand[]): UiStep => ({ ui, commands })

/** Runs each step on the state the last one left, and gathers their commands. */
export function chain(start: UiStep, ...steps: ((ui: UiState) => UiStep)[]): UiStep {
  return steps.reduce<UiStep>((acc, step) => {
    const next = step(acc.ui)
    return { ui: next.ui, commands: [...acc.commands, ...next.commands] }
  }, start)
}
