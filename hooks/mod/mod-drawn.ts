import type { DemoCopy, Dialog } from '../../types'
import { type ScreenTab, screenText } from '../../core/domain/inbox-text'
import type { Mod } from './mod-ports'
import type { TabOnScreen } from '../../core/runtime/host-prs'
import { conversation, drawnSession } from './mod-sessions'
import { paneState } from './mod-state'
import { modUiOf } from './mod-ui'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import { shownStopOf, type ShownStop } from '../../core/view/banners'
import { sessionView, type SessionView } from '../../core/view/session-view'
import { withDialogRow } from '../../core/view/dialog-row'
import { screenTabOf } from '../../core/view/tabs'
import { SETTLED_MS } from '../../core/view/timing'
import { NO_SYNC_INPUTS } from '../../core/view/sync-state'
import { notesOf } from '../../core/view/ui-controller'
import { holdsOf } from '../../core/view/ui-controller-reply'
import type { UiState } from '../../core/view/ui-controller-types'

type DrawnCalls = Pick<Mod, 'clock' | 'pane'> & {
  atoms: Pick<Mod['atoms'], 'ui' | 'session' | 'demo' | 'demoRecording' | 'unreadable' | 'redraw' | 'away' | 'dialogs'>
}

/** The pane's state: the saved controller state, with the terminal's config while it draws the pane, else desktop's. */
export async function readUi(m: DrawnCalls): Promise<UiState> {
  const ui = modUiOf(await m.atoms.ui.read(), paneState.drawsTerminal ? 'terminal' : paneState.paneLook)

  return { ...ui, listInput: paneState.listInput, nextPressId: Math.max(ui.nextPressId, paneState.nextPressId) }
}

/** What the drawn session is built from, read at one moment. */
export function drawnReads(m: DrawnCalls) {
  return Promise.all([
    m.atoms.session.read(),
    readUi(m),
    m.atoms.demo.read(),
    m.atoms.demoRecording.read(),
    m.atoms.unreadable.read(),
    m.clock.now(),
    m.atoms.dialogs.read(),
    m.atoms.redraw.read(),
    // The minute tick while the person is away redraws the ages.
    m.atoms.away.read(),
  ])
}

/** The drawn session and its view. `canScrollConversation` is whether the surface drawing it can scroll the conversation. */
export async function drawnState(m: DrawnCalls, canScrollConversation = false) {
  return drawnOf(await drawnReads(m), canScrollConversation)
}

/** The drawn session and its view, from `reads`. */
export function drawnOf(
  reads: Awaited<ReturnType<typeof drawnReads>>,
  canScrollConversation = false,
): Omit<DemoCopy, 'stop'> & {
  /** The stop to draw: the one Claude Code reported, or a turn whose process ended. */
  stop: ShownStop | null
  view: SessionView
  ui: UiState
  isDemo: boolean
  showsDemoNotices: boolean
  isUnread: boolean
  /** The kind of Claude's own dialog that waits on the person, or null. A demo shows none. */
  openDialog: Dialog['kind'] | null
  lastTypedMessageAt: number | null
  now: number
} {
  const [session, ui, demo, isDemoRecording, unreadable, now, dialogs] = reads
  const { ledger, stop, prViews, lastActions, presence } = session
  const turns = { turnsStarted: presence.turnsStarted, turnsApplied: presence.turnsApplied }
  const notes = notesOf(ui)
  const drawn: DemoCopy = demo
    ? { ...demo, notes }
    : {
        ledger,
        stop,
        prViews,
        lastActions,
        notes,
        turns,
      }

  const isUnread = demo === null && unreadable === conversation.id

  const drawnFrom = drawnSession(session, drawn, demo !== null, now)
  const dialog = demo === null ? (dialogs[0] ?? null) : null
  const shared = sessionView(drawnFrom, now, SETTLED_MS, holdsOf(ui, now), notes, canScrollConversation, {
    ...NO_SYNC_INPUTS,
    isReadFailed: isUnread,
    openDialog: dialog?.kind ?? null,
    isDemo: demo !== null,
  })
  const view = withDialogRow(shared, dialog, CLAUDE_CODE.agent)

  return {
    ...drawn,
    stop: demo === null ? shownStopOf(session) : drawn.stop,
    lastActions: view.lastActions,
    view,
    ui,
    lastTypedMessageAt: presence.lastTypedMessageAt,
    isDemo: demo !== null,
    showsDemoNotices: demo !== null && !isDemoRecording,
    isUnread,
    openDialog: dialog?.kind ?? null,
    now,
  }
}

export async function isPaneShown(m: DrawnCalls) {
  return (await m.pane.find().catch(() => undefined))?.isShown === true
}

/** The tab the person can see in the pane, or null while the pane is hidden. */
export async function tabOnScreen(m: DrawnCalls): Promise<TabOnScreen> {
  return (await isPaneShown(m)) ? (await readUi(m)).tab : null
}

export async function isPrsTabShown(m: DrawnCalls) {
  return (await tabOnScreen(m)) === 'prs'
}

/** The tab the pane shows, as the inbox model is told: the page tab when one shows, else the row tab. */
export async function shownScreenTab(m: DrawnCalls): Promise<ScreenTab> {
  return screenTabOf((await readUi(m)).tab)
}

export async function screen(m: DrawnCalls) {
  return screenText(CLAUDE_CODE, await isPaneShown(m), await shownScreenTab(m))
}

export function redraw(m: DrawnCalls) {
  return m.atoms.redraw.update(n => n + 1)
}

export function later(m: DrawnCalls, waitMs: number, run: () => unknown) {
  void (async () => {
    await m.clock.sleep(waitMs)
    await run()
  })().catch(() => undefined)
}

/** Reads the /config theme into `THEME`, which the pane draws its colors from. */
export async function syncTheme(m: Pick<Mod, 'setup'> & { atoms: Pick<Mod['atoms'], 'theme'> }) {
  const theme = await m.setup.theme().catch(() => undefined)
  await m.atoms.theme.update(() => (typeof theme === 'string' ? theme : ''))
}
