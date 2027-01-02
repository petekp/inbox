import type { Draft, LastAction, PointsPageUi, RowNote, SentPrompt, SentReply } from './press'
import type { PointAnswer } from './items'
import type { Ledger } from './ledger'
import type { Away, Cursor, DemoCopy, Dialog, OldPresence, PageTab, PrViews, Session, Stop, Tab } from './session'

/** What a look sets once. Each value is a difference on purpose in docs/looks.md. */
export type LookConfig = {
  /** Running marks drawn as text frames, which need a wake per frame, or pulsed by the look itself. */
  runningMarks: 'frames' | 'pulse'
  /** A title tint drawn in steps, once at its end, or animated by the look itself. */
  titleTint: 'steps' | 'end' | 'self'
  /** Undo timed from the session's close, or from the look's first read of the settled row. */
  undoClock: 'session' | 'first-read'
  /** Whether the look's clicks carry the system's click count, so `ClickRun` judges a second click and no click needs the press guard. */
  countsClicks: boolean
  /**
   * Set when the app can stop a send without an error. A row whose reply it stopped still offers its answers, so they
   * act while the reply counts as out.
   */
  canLoseSends?: true
}

/** What the host last said about itself. */
export type HostFacts = {
  isFetchingPrs: boolean
  /** Something in the Asks tab's place waits on the person: a stop, an unreadable conversation, a host not heard. */
  hasAsksBlocker: boolean
  lastTypedMessageAt: number | null
  /** Rows that arrive move the person to no other tab, as on a coordinator's page, whose tabs hold other sessions' rows too. */
  keepsTab?: boolean
  /** Whether a row of a session the coordinator runs waits, or `unread` when one not read yet may have one. */
  runAsks?: 'waiting' | 'unread' | 'none'
}

export type InputKind = 'click' | 'key'

/**
 * A row tab's cursor. `id: null` means no row was picked, so the first waiting row opens. `index` is the row's place
 * among the tab's rows at the last read, or -1 for an id that is not a row, such as a fold line a look selects.
 * `guard` is the input that opened the row, which a second press by the same input cannot land on for
 * `PRESS_GUARD_MS`. `startedOn` names the row when that input was on its own title, which can then turn it again.
 * `pressMovedAt` is when the person's own press closed or replied on the row the cursor was on and so moved it here,
 * which holds off keys for as long. A cursor the person moved has none. `isByItself` says that a read moved it here.
 */
export type UiCursor = {
  id: string | null
  index: number
  guard: { by: InputKind; at: number; startedOn?: string } | null
  pressMovedAt?: number
  isByItself?: true
}

export type PressOut = {
  pressId: number
  rowId: string
  tab: Tab | PageTab
  action: string
  isReply: boolean
  at: number
  /** The `at` of the row's last action when it was pressed, or null when it had none. Missing on a press an older version saved. */
  atBefore?: number | null
  /** The row's last action when it was pressed, as `lastActionKey` gives it, so a look can tell when a view shows the press. */
  lastBefore: string
  /** The input that pressed. A click that closes its row guards the row the cursor moves to. */
  by: InputKind
  /** What the row asked when it was pressed, as `askedOf` hashes it. Missing on a PR's row and a press an older version saved. */
  asked?: string
  /** The person made another press on the goal since, so this press made again is a new one. */
  isFollowed?: boolean
}

/** A look's interaction state, which the shared controller in `core/view/ui-controller.ts` keeps. */
export type UiState = {
  config: LookConfig
  host: HostFacts

  tab: Tab | PageTab
  isHelpShown: boolean
  shownSince: number | null
  /** The times since `shownSince` when the person could not see the tab. The last one has no end while they cannot. */
  timesAway: { from: number; to: number | null }[]
  isVisible: boolean
  isOpening: boolean
  /** The next read moves to Asks if a row waits there. */
  opensOnAsks: boolean
  /** When the person last left the look, or null when they never did. */
  leftAt: number | null
  rowsSeen: Partial<Record<Tab, string[]>>
  heldArrivals: Partial<Record<Tab, string[]>>
  /** Each new row's tab, and when its tab first showed it, or null until then. */
  newRows: Record<string, { tab: string; shownAt: number | null }>
  /** When the look first saw each closed row and each done press result, for their tints. */
  closedSeen: Record<string, number>
  /** The press results the look saw before they were done, so a tint starts once one is. */
  pendingResults: string[]

  selection: Record<Tab, UiCursor>
  statusSelection: string | null
  waitingSeen: Partial<Record<Tab, string[]>>
  /** The row each tab opened by itself at the last read. Missing on a state saved before the inbox kept it. */
  openedByItself?: Partial<Record<Tab, string | null>>
  /**
   * The row the pane draws open, and the closed rows still in place that were open as they closed. Their titles keep
   * the line they were on. Missing on a state saved before the inbox kept it.
   */
  openRows?: { open: string | null; closed: string[] }
  heldClose: Partial<Record<Tab, string>>
  /** The row an Undo brings back, which the cursor selects once it waits again, guarded when a click pressed Undo. */
  restoring: {
    id: string
    at: number
    by: InputKind
    reply?: string
    points?: Record<string, PointAnswer>
    /** The `at` of the held press that carried `points`. */
    heldAt?: number
  } | null
  collapses: Record<string, { isCollapsed: boolean; at: number }>
  /**
   * The rows the person put off for later that no session saves a fold of, by id, with what each said then. Missing
   * while there are none.
   */
  putOff?: Record<string, string>
  /**
   * The row whose reply waits on the agent that the person opened on `tab`. Such a row draws collapsed until they open
   * it, and folds again once the cursor leaves it.
   */
  handOffOpened: { tab: Tab; id: string } | null
  /**
   * The row with the cursor that the person last replied on, and the reply's press. The cursor moves on once the host
   * takes the reply. Null once the cursor leaves the row, a field opens, another press goes out or the reply is refused.
   */
  repliedOn: { tab: Tab; id: string; pressId: number; by: InputKind } | null
  statusUnfolded: string[]
  /**
   * The choices the agent made alone that the line counting them opened to, by id: since when each one's own line has
   * been in view, or null while it is not, and whether the host was told that it was long enough to count. Missing while
   * there are none.
   */
  choiceLines?: Record<string, { since: number | null; isTold: boolean }>
  optionsShown: string[]

  typing: string | null
  /** The question whose points page is open. Null, or absent, while none is. */
  pointsPage?: PointsPageUi | null
  drafts: Record<string, Draft>
  discarded: Record<string, number>
  /** While the sample shows, what the person typed in the real inbox. The rows of both can share an id. */
  beforeDemo?: Pick<UiState, 'drafts' | 'discarded' | 'sentReplies'> | null
  pressesOut: Record<number, PressOut>
  nextPressId: number
  sentReplies: Record<string, SentReply>
  notes: Record<string, RowNote>
  /** Why a press on each row failed, with what the row asked when it was pressed, as `PressOut` has it. */
  errors: Record<string, { text: string; at: number; asked?: string }>
  notice: { text: string; at: number; isError: boolean } | null

  /** When the person's use of the list began and when it last went on, and whether the pointer rests on the Status page's note or on the choices above it. */
  listInput: { since: number; last: number; isOnNote?: true } | null
  undoSeen: Record<string, number>

  demoReplies: { pressId: number; dueAt: number }[]
}

declare module 'claude-code' {
  interface PluginState {
    inbox: {
      /** The Claude Code theme in use, such as `dark` or `light-ansi`; '' until read. */
      theme: string
      /** The drawn conversation's session. `revision` counts its writes. */
      session: Session & { revision: number }
      away: Away
      /** The pane's interaction state for the drawn conversation, as the shared controller keeps it. Null until first used. */
      ui: UiState | null
      dialogs: Dialog[]
      /** The fold under the pointer on desktop: an Asks fold's kind, or `status-` and a Status fold's id. */
      foldHover: string | null
      /** The sample entries the band and pane show instead of the session's own, while `/inbox demo` is on. */
      demo: DemoCopy | null
      /** Whether `/inbox demo recording` started the demo, which then leaves out the notices that mark its samples. */
      isDemoRecording: boolean
      /** The conversation whose saved session the store could not read. Saves skip it until a read succeeds. */
      unreadable: string | null
      /** A fresh value redraws the pane, as when a row's note or a Queued label is due. */
      redraw: number
      /** A fresh value redraws only the pane, for the next frame of a running mark. */
      runningFrame: number
      /** A fresh value asks the inline pane again, so its tab column reads where the window stands after the engine's own scrolls. */
      railCheck: number
      /** The line the person sees under each inbox tool call that has one, by the call's `tool_use_id`. */
      personLines: Record<string, string>
      /** Builds before the shared session kept the session in these fields. `upgradeDrawn` moves them into `session`. */
      ledger: Ledger
      presence: OldPresence
      prViews: PrViews
      stop: Stop | null
      lastActions: Record<string, LastAction>
      sent: SentPrompt[]
      untrackedSent: { sessionId: string; text: string }[]
      /** Builds before the shared controller kept the pane's state in these fields. `upgradeState` moves them into `ui`. */
      tab: Tab
      page: PageTab | null
      selection: Record<Tab, Cursor>
      statusSelection: string | null
      typing: string | null
      drafts: Record<string, Draft>
      discarded: Record<string, number>
      shown: { tab: Tab | PageTab; isDemo: boolean; since: number } | null
      notes: Record<string, RowNote>
      statusUnfolded: string[]
      optionsShown: string[]
      isHelpShown: boolean
    }
  }
}
