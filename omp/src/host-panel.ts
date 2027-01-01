import { version } from '../package.json'

import type { PrPress } from '../../core/view/pr-press'
import { startedFile, startHerdrFile } from '../../core/remote/herdr-app'
import { startLocalPress } from '../../core/remote/local-press'
import type { LocalPressOutcome } from '../../core/domain/session-tree'
import type { StartedFile } from '../../core/remote/herdr-app'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import type { RowPress } from '../../core/domain/presses'
import type { Precondition } from '../../core/domain/preconditions'
import { lookEndedOn, withLook } from '../../core/runtime/session-status'
import type { ShownRows } from '../../core/domain/status-children'
import { withHolds } from '../../core/runtime/session-presses'
import { choicesListed } from '../../core/runtime/session-presence'
import { sessionView } from '../../core/view/session-view'
import { shownStopOf } from '../../core/view/banners'
import { NO_SYNC_INPUTS } from '../../core/view/sync-state'
import { press, wakeAfterSettle } from '../../core/runtime/host-press'
import type { PressOutcome } from '../../core/runtime/host-press'
import { heldReplies, NO_HOLDS, RUNNING_FRAME_MS } from '../../core/view/timing'
import type { Holds } from '../../core/view/timing'
import type { RowNote } from '../../types'
import { TYPED_SAVE_MS } from '../../core/view/typed-words'
import { isUiWorthKeeping } from '../../core/view/ui-controller'
import type { UiState } from '../../core/view/ui-controller-types'
import type { ShownTab } from '../../core/view/tabs'
import type { PanelSource } from './controller'
import { bandLines, withScreenReadFailed, type PanelScreen, type Style } from './panel'
import { readState } from './state'
import { sessionIdOf, sessionOwner } from './host-context'
import { withCollapse } from '../../core/view/collapse'
import type { HostContext, OmpContext } from './host-context'
import type { SessionCalls } from './host-sessions'
import type { OmpHerdrAsk } from './host-herdr-ask'

/** What a panel needs from the host. */
export type Inbox = {
  screen(ctx: OmpContext, holds?: Holds, notes?: Record<string, RowNote>): Promise<PanelScreen>
  /**
   * Marks the panel open, showing its first tab from `openedAt`, and runs what a freshly opened panel needs: Done
   * messages due, and a PR fetch when due.
   */
  openPanel(ctx: OmpContext, openedAt: number): Promise<void>
  /** Records the tab an open panel shows. A new tab saves `holds`, with the showing the panel started. */
  showTab(ctx: OmpContext, tab: ShownTab, holds: Holds): void
  /**
   * Closes the panel. The rows the kept drafts hold stay in place, and the panel's state is saved for a later omp when
   * it holds a draft or a reply on its way.
   */
  closePanel(ctx: OmpContext): void
  /** The panel state a panel of this session kept, in this omp or saved by an earlier one, or null. */
  savedUi(ctx: OmpContext): Promise<UiState | null>
  /** Keeps the panel's state for the next panel, and saves the rows `holds` names as held. */
  keepUi(ctx: OmpContext, ui: UiState, holds: Holds): void
  /** Notes that the panel has the Status subject rows `ids` on screen now, for the look under way. */
  showRows(ctx: OmpContext, ids: string[]): void
  /** Saves that the person saw the choices `ids` in the Status page's open list. */
  listChoices(ctx: OmpContext, ids: string[]): void
  fetchPrsWhenDue(ctx: OmpContext, isTabShown: boolean): void
  /**
   * Asks Herdr about the running delegates at most each `HERDR_CHECK_MS`, so a delegate's row follows Herdr while the
   * session waits. The panel asks while it shows the Status.
   */
  checkDelegatesWhenDue(ctx: OmpContext): void
  /** Calls `listener` after the session's saved state changes. Returns how to stop. */
  onChange(ctx: OmpContext, listener: () => void): () => void
  /** Applies a press for the session. */
  press(ctx: OmpContext, p: RowPress | PrPress, holds: Holds, when?: Precondition[]): Promise<PressOutcome>
  /**
   * Applies a file the Herdr look wrote: a press, whose opens and copies it may have run, or a look at the Status. Gives
   * what waits for the agent's turn to end.
   */
  herdrFile(ctx: OmpContext, file: HerdrFile): Promise<StartedFile>
  /** Applies a press a scoped inbox wrote, as `startLocalPress` says. Gives what waits for the agent's turn to end. */
  localPress(ctx: OmpContext, file: HerdrFile): Promise<StartedFile>
  /** Runs Resume as the shared press, which saves it to the session, where every look reads it. Gives why it was not saved. */
  resume(ctx: OmpContext, holds: Holds): Promise<string | null>
  /** Saves the row `row` as collapsed or expanded. */
  collapse(ctx: OmpContext, row: string, isCollapsed: boolean): Promise<void>
}

const RESUME_PRESS: RowPress = { action: 'resume', id: 'session' }

/**
 * What a session saves of its panel's state: the rows its drafts hold, and the state itself when it holds a draft or a
 * reply on its way.
 */
export function keptUi(kept: UiState | null): { heldRows: string[]; ui: UiState | null } {
  const heldRows = Object.keys(heldReplies({ typing: null, drafts: kept?.drafts ?? {} }))
  return { heldRows, ui: kept !== null && isUiWorthKeeping(kept) ? kept : null }
}

export function panelCalls(context: HostContext, sessions: SessionCalls, herdrAsk: OmpHerdrAsk) {
  const { deps, dir, openPanels, uiStates, prFetches, listeners, memory, inboxModelOf } = context
  const { change, hostFor, fetchPrsWhenDue, checkDelegatesWhenDue, wakeLater } = sessions
  /** When each Status subject row was last on screen in each session's look under way, by session id. */
  const shownRows = new Map<string, Map<string, number>>()
  /** The rows the session's look showed. The next look starts with none. */
  const takeShownRows = (id: string): ShownRows => {
    const rows = Object.fromEntries(shownRows.get(id) ?? [])
    shownRows.delete(id)
    return rows
  }

  async function releasePanel(id: string, reason?: 'clear') {
    const wasOpen = openPanels.delete(id)
    typedSaves.delete(id)
    const shown = takeShownRows(id)
    if (reason === 'clear') {
      uiStates.delete(id)
      return
    }
    const ui = uiStates.get(id)
    if (!wasOpen && !ui) return
    const now = deps.now()
    await change(id, s => ({
      ...lookEndedOn(s, now, shown, ui?.listInput),
      ...keptUi(ui ? { ...ui, listInput: null } : s.ui),
      shownSince: null,
    }))
    if (!openPanels.has(id) && uiStates.get(id) === ui) uiStates.delete(id)
  }

  /** The sessions whose panel has typed words that wait for their save. */
  const typedSaves = new Set<string>()

  function saveTyped(id: string) {
    typedSaves.delete(id)
    const ui = uiStates.get(id)
    if (ui && openPanels.has(id)) deps.background(change(id, s => ({ ...s, ui: keptUi(ui).ui })))
  }

  /** Saves the panel's typed words: at once when no field is open, else `TYPED_SAVE_MS` after the first unsaved edit. */
  function typedChanged(ctx: OmpContext, id: string, ui: UiState) {
    if (ui.typing === null) return saveTyped(id)
    if (typedSaves.has(id)) return
    ctx.setTimeout(() => saveTyped(id), TYPED_SAVE_MS)
    typedSaves.add(id)
  }

  const inbox: Inbox = {
    screen: async (ctx, holds = NO_HOLDS, notes = {}) => {
      const id = sessionIdOf(ctx)
      const s = await readState(dir, id)
      const openDialog = context.openDialogs.get(id)?.[0]?.kind ?? null

      return {
        view: sessionView(
          { ...s, prViews: { ...s.prViews, isGhMissing: memory.isGhMissing } },
          deps.now(),
          deps.settleWindowMs,
          holds,
          notes,
          false,
          { ...NO_SYNC_INPUTS, isFetchingPrs: prFetches.isFetching(id), openDialog },
        ),
        ...inboxModelOf(ctx),
        isGhMissing: memory.isGhMissing,
        herdrModFailure: memory.herdrModFailure,
        herdrAsk: memory.herdrAsk,
        isFetchingPrs: prFetches.isFetching(id),
        stop: shownStopOf(s),
        sent: s.sent,
        openDialog,
        version,
        isNextBuild: deps.isNextBuild,
      }
    },
    openPanel: async (ctx, openedAt) => {
      const id = sessionIdOf(ctx)
      openPanels.set(id, 'needsYou')
      deps.background(change(id, s => ({ ...s, shownSince: openedAt })))
      await wakeAfterSettle(hostFor(ctx)).catch(() => undefined)
      fetchPrsWhenDue(ctx, false)
    },
    showTab: (ctx, tab, holds) => {
      const id = sessionIdOf(ctx)
      if (!openPanels.has(id)) return
      const isChanged = openPanels.get(id) !== tab
      openPanels.set(id, tab)
      const now = deps.now()
      if (isChanged) {
        const shown = takeShownRows(id)
        deps.background(change(id, s => withHolds(withLook(s, tab === 'overview', now, shown, holds.listInput), holds)))
      }
      if (isChanged && tab === 'overview') checkDelegatesWhenDue(ctx)
      if (isChanged && tab === 'prs') fetchPrsWhenDue(ctx, true)
    },
    closePanel: ctx => deps.background(releasePanel(sessionIdOf(ctx))),
    savedUi: async ctx => {
      const id = sessionIdOf(ctx)
      return uiStates.get(id) ?? (await readState(dir, id)).ui
    },
    keepUi: (ctx, ui, holds) => {
      const id = sessionIdOf(ctx)
      if (!openPanels.has(id)) return
      const prior = uiStates.get(id)
      uiStates.set(id, ui)
      if (ui.drafts !== prior?.drafts || ui.sentReplies !== prior.sentReplies) typedChanged(ctx, id, ui)
      if (prior && prior.shownSince === holds.shownSince) {
        const before = Object.keys(heldReplies(prior))
        const after = Object.keys(holds.replies)
        if (before.length === after.length && before.every((row, index) => row === after[index])) return
      }
      deps.background(change(id, s => withHolds(s, holds)))
    },
    showRows: (ctx, ids) => {
      const id = sessionIdOf(ctx)
      if (openPanels.get(id) !== 'overview') return
      const first = !shownRows.has(id)
      const rows = shownRows.get(id) ?? new Map<string, number>()
      const now = deps.now()
      for (const row of ids) rows.set(row, now)
      shownRows.set(id, rows)
      if (first) deps.background(change(id, s => withLook(s, true, now, {})))
    },
    listChoices: (ctx, ids) => deps.background(change(sessionIdOf(ctx), s => choicesListed(s, ids))),
    fetchPrsWhenDue,
    checkDelegatesWhenDue,
    onChange: (ctx, listener) => {
      const id = sessionIdOf(ctx)
      const set = listeners.get(id) ?? new Set()
      set.add(listener)
      listeners.set(id, set)

      return () => {
        set.delete(listener)
        if (set.size === 0 && listeners.get(id) === set) listeners.delete(id)
      }
    },
    press: async (ctx, p, holds, when) => {
      const owner = sessionOwner(ctx, memory)
      const outcome = await press(hostFor(ctx), p, false, holds, undefined, when)
      if (outcome.wakesAfterSettle) wakeLater(ctx, owner)

      return outcome
    },
    herdrFile: async (ctx, file) => {
      const owner = sessionOwner(ctx, memory)
      return startedFile(await startHerdrFile(hostFor(ctx), file, sessionIdOf(ctx)), outcome => {
        if (outcome.wakesAfterSettle) wakeLater(ctx, owner)
      })
    },
    localPress: async (ctx, file) => {
      const owner = sessionOwner(ctx, memory)
      const id = sessionIdOf(ctx)
      const record = (pressId: string, o: LocalPressOutcome) => context.pressOutcomes.add(id, pressId, o)
      return startedFile(await startLocalPress(hostFor(ctx), file, record), outcome => {
        if (outcome.wakesAfterSettle) wakeLater(ctx, owner)
      })
    },
    resume: async (ctx, holds) => (await press(hostFor(ctx), RESUME_PRESS, false, holds)).error,
    collapse: async (ctx, row, isCollapsed) => {
      await change(sessionIdOf(ctx), s => withCollapse(s, row, isCollapsed, deps.now()))
    },
  }

  function band(ctx: OmpContext, style: Style, render: () => void) {
    const owner = sessionOwner(ctx, memory)
    let screen: PanelScreen | null = null
    let newest = 0
    let frames: ReturnType<typeof setInterval> | null = null
    let disposed = false
    const refresh = async () => {
      const mine = ++newest
      const next = await inbox.screen(ctx).catch(() => null)
      if (disposed || !owner.isCurrent() || newest !== mine) return
      if (!next && (!screen || screen.isReadFailed)) return
      if (next) screen = next
      else if (screen) screen = withScreenReadFailed(screen)
      const checking = screen?.view.sync.ledger.is === 'checking'
      if (!frames && checking) {
        frames = setInterval(render, RUNNING_FRAME_MS)
        frames.unref()
      } else if (frames && !checking) {
        clearInterval(frames)
        frames = null
      }
      render()
    }
    const stop = inbox.onChange(ctx, () => void refresh())
    function dispose() {
      if (disposed) return
      disposed = true
      if (frames) clearInterval(frames)
      owner.signal.removeEventListener('abort', dispose)
      stop()
    }
    owner.signal.addEventListener('abort', dispose, { once: true })
    void refresh()

    return {
      render: (width: number) => (screen ? bandLines(screen, width, deps.now(), style) : []),
      invalidate: () => {},
      dispose,
    }
  }

  const liveSource = (ctx: OmpContext): PanelSource => ({
    screen: (holds, notes) => inbox.screen(ctx, holds, notes),
    press: async (p, holds, _pressId, when) => {
      const outcome = await inbox.press(ctx, p, holds, when)

      return {
        error: outcome.error,
        note: outcome.note,
        isUnconfirmed: outcome.isUnconfirmed,
        isRowFailed: outcome.isRowFailed,
      }
    },
    resume: holds => inbox.resume(ctx, holds),
    answerHerdr: herdrAsk.answer,
    followInput: herdrAsk.followInput,
    collapse: (id, isCollapsed) => inbox.collapse(ctx, id, isCollapsed),
    savedUi: () => inbox.savedUi(ctx),
    keepUi: (ui, holds) => inbox.keepUi(ctx, ui, holds),
    fetchPrsWhenDue: isTabShown => inbox.fetchPrsWhenDue(ctx, isTabShown),
    checkDelegatesWhenDue: () => inbox.checkDelegatesWhenDue(ctx),
    shown: (tab, holds) => inbox.showTab(ctx, tab, holds),
    showedRows: ids => inbox.showRows(ctx, ids),
    listedChoices: ids => inbox.listChoices(ctx, ids),
    onChange: listener => inbox.onChange(ctx, listener),
  })

  return { inbox, liveSource, releasePanel, band }
}
