import type { Session, UiState } from '../../types'
import { childrenCutOff } from '../../core/domain/children'
import { withReplyWaitEnded } from './explanation-reply'
import { isBlankLedger } from '../../core/domain/ledger'
import { idsInSaved, savedReadAgain, withSeparateRowIds } from '../../core/domain/ledger-reading'
import { placeChange, sessionFolder } from './mod-commands'
import { isPrsTabShown, redraw, syncTheme } from './mod-drawn'
import type { Mod } from './mod-ports'
import { wakeForHeldSends } from './mod-press-run'
import { readSaved, readSettled } from './mod-saves'
import { replaceDrawn } from './mod-session-write'
import {
  broughtBack,
  conversation,
  currentOwner,
  isCurrent,
  cutOffUpdate,
  type LoadedBy,
  type Owner,
  type SavedRecord,
  withLoadedToolFields,
  withoutRowActions,
} from './mod-sessions'
import { cancelUndoScroll, mod, paneState, sessionState } from './mod-state'
import { bringTypedBack, changeUiWithRows, enterUi } from './mod-ui-loop'
import { catchUpNow, discardPendingUpdates } from './mod-updates'
import { upgradeState } from './mod-upgrade'
import { tabPrs } from '../../core/domain/pr-fetch'
import { upgradeSession } from '../../core/view/session-files'
import { asDrafts, typedWords, withRowsRenamed, withTypedWords } from '../../core/view/typed-words'
import { forkedFrom, ledgerWithoutPresses, statusChanged } from '../../core/runtime/session-status'
import { cutOffTurn } from '../../core/runtime/session-turns'
import { openTurn } from '../../core/domain/presence'
import { findRunner, isRunnerGone } from './mod-runner'

/**
 * Loads the conversation `id` the session runs: at the start, and after
 * /clear, /resume or /branch, which switch conversations under a new session
 * id without a session.start.
 */
function loadConversation(m: Mod, id: string, by: LoadedBy, forkedFrom?: string): Promise<void> {
  // A second load of the same conversation, such as the minute's tick while a prompt loads it, waits on the first
  // rather than stopping it, so the first caller never resumes with no conversation loaded. A load for another
  // reason, such as /clear while a start load runs, replaces it, since the reason decides how the rows load.
  const running = loading
  if (
    running &&
    running.id === id &&
    running.by === by &&
    running.forkedFrom === forkedFrom &&
    running.revision === sessionState.loadRevision
  )
    return running.done
  const revision = ++sessionState.loadRevision
  let markRowsLoaded = () => {}
  const rowsLoaded = new Promise<void>(resolve => (markRowsLoaded = resolve))
  const done = prepareConversation(m, id, revision, by, forkedFrom).finally(() => {
    markRowsLoaded()
    if (loading?.done === done) loading = null
  })
  loading = { id, by, forkedFrom, revision, done, rowsLoaded, markRowsLoaded }

  return done
}

/** The running load: its promise, and `rowsLoaded`, which resolves once its saved rows are back and drawn. */
let loading: {
  id: string
  by: LoadedBy
  forkedFrom: string | undefined
  revision: number
  done: Promise<void>
  rowsLoaded: Promise<void>
  markRowsLoaded: () => void
} | null = null

/** Loads the conversation the engine names, if it names one. The engine can give no id at a hot reload's start. */
export async function loadStartedConversation(m: Mod) {
  const id = await m.conversation.id()
  if (id !== '') await loadConversation(m, id, 'mod-start')
}

/**
 * Loads the conversation the engine names while none is loaded, as after a hot reload whose engine gave no id. A
 * prompt can load it while the engine answers, and a second load would cut off the turn that prompt started.
 */
export async function loadMissingConversation(m: Mod) {
  const id = await m.conversation.id()
  if (id !== '' && conversation.id === '' && !sessionState.ended) await loadBoundConversation(m, id)
}

export function loadBoundConversation(m: Mod, id: string): Promise<void> {
  if (loading?.id === id && loading.revision === sessionState.loadRevision) return loading.rowsLoaded
  const ended = sessionState.ended
  const parent = ended?.reason === 'resume' ? ended.id : undefined
  const by = ended?.reason === 'clear' ? 'clear' : ended || conversation.id ? 'resume' : 'mod-start'

  return loadConversation(m, id, by, parent || undefined)
}

/**
 * The owner of the conversation the session runs, once its saved rows are back, so a change is never saved for no
 * conversation or over rows a load has yet to bring back. A hot reload can leave none loaded, so it loads the one the
 * engine names. Null when the engine names none, or when the session moved to another conversation meanwhile.
 */
export async function loadedOwner(m: Mod): Promise<Owner | null> {
  const activeLoad = loading?.revision === sessionState.loadRevision ? loading : null
  const generation = conversation.generation
  const id = activeLoad?.id ?? (conversation.id || (await m.conversation.id()))
  if (!id || generation !== conversation.generation) return null
  if (!activeLoad && conversation.id === '') {
    if (id === sessionState.ended?.id) return null
    void loadBoundConversation(m, id).catch(() => undefined)
  }
  // A load that replaces the one awaited, as /clear's does, brings the rows back in its place.
  let awaited: typeof loading = null
  while (loading?.id === id && loading !== awaited) {
    awaited = loading
    await awaited.rowsLoaded
  }

  return conversation.id === id && generation === conversation.generation ? currentOwner() : null
}

async function prepareConversation(m: Mod, id: string, revision: number, by: LoadedBy, forkedFrom?: string) {
  const writesAtRead = sessionState.savedWrites
  const [sessionRoot, saved] = await Promise.all([m.conversation.root(), readSettled(m.saves, id)])
  if (revision !== sessionState.loadRevision) return
  const applying = sessionState.applyingConversation.then(async () => {
    if (revision !== sessionState.loadRevision) return
    // A write to a saved session after the read above, such as a refused Done message, is read again.
    const latest = writesAtRead === sessionState.savedWrites ? saved : await readSettled(m.saves, id)
    // A fork continues its parent's inbox, so a new id with no saved state starts from the parent's.
    const parent = latest?.session || !forkedFrom ? null : await readSettled(m.saves, forkedFrom)
    await applyConversation(m, id, revision, by, sessionRoot, latest, parent?.session)
  })
  sessionState.applyingConversation = applying.catch(() => undefined)
  return applying
}

async function applyConversation(
  m: Mod,
  id: string,
  revision: number,
  by: LoadedBy,
  sessionRoot: string,
  saved: { session: SavedRecord | undefined } | null,
  parent?: SavedRecord,
) {
  paneState.loadingRevision = revision
  try {
    await loadConversationRows(m, id, revision, by, sessionRoot, saved, parent)
  } finally {
    endConversationLoad(m, revision)
  }
}

/** The loaded conversation's rows are drawn: the controller sees the pane as it is, and opens it on them. */
function endConversationLoad(m: Mod, revision: number) {
  if (loading?.revision === revision) loading.markRowsLoaded()
  if (paneState.loadingRevision !== revision) return
  paneState.loadingRevision = null
  if (revision !== sessionState.loadRevision) return
  sessionState.isConversationLoading = false
  void redraw(m)
  void m.sendUi(['read']).catch(() => undefined)
}

async function loadConversationRows(
  m: Mod,
  id: string,
  revision: number,
  by: LoadedBy,
  sessionRoot: string,
  saved: { session: SavedRecord | undefined } | null,
  parent?: SavedRecord,
) {
  if (revision !== sessionState.loadRevision) return
  const isLoading = () => revision === sessionState.loadRevision && conversation.id === id
  cancelUndoScroll()
  sessionState.ended = null
  conversation.id = id
  conversation.root = sessionRoot
  conversation.loadedBy = by
  sessionState.isReadingAgain = false
  sessionState.resumeFailure = null
  // A reload stops any update the previous load had running, and state outlives
  // it, so an update in flight at load was cut off: record it as failed.
  // The theme read at the start is gone after /clear, so each conversation reads it.
  const [current] = await Promise.all([upgradeState(m), syncTheme(m)])
  const loadedAt = await m.clock.now()
  if (isLoading()) conversation.loadedAt = loadedAt
  // The pane now shows another conversation, so it opens on it as on a new showing.
  await enterUi(m, id, saved?.session?.typed)
  const turns = await earlierTurns(m)
  const cutOff = (s: Session) => {
    const loaded = statusChanged(cutOffTurn(cutOffUpdate(s), loadedAt), o => childrenCutOff(o, loadedAt))

    return { ...loaded, lastActions: withReplyWaitEnded(loaded.lastActions) }
  }
  const isFresh = isBlankLedger(current)
  // Before notePlace's save, so this conversation is never saved with the previous one's tool fields.
  await replaceDrawn(m, s => {
    const loaded = withLoadedToolFields(cutOff(s), by, saved?.session, parent, turns)
    if (saved !== null || !isFresh) return loaded
    return { ...loaded, ledger: withSeparateRowIds(loaded.ledger, loadedAt) }
  })
  if (revision !== sessionState.loadRevision) return
  const isUnread =
    (await m.atoms.unreadable.update(u =>
      isLoading() ? (isFresh ? (saved === null ? id : null) : u === id ? u : null) : u,
    )) === id
  if (!isLoading()) return
  if (saved !== null) await bringBack(m, parent ?? saved.session, isLoading, parent !== undefined)
  if (!isLoading()) return
  void notePlace(m)
  void findRunner(m).catch(() => undefined)
  endConversationLoad(m, revision)
  const { ledger, presence } = await m.atoms.session.read()
  const isEmpty = isBlankLedger(ledger)
  const needsCatchUp =
    presence.ledgerState !== 'current' ||
    presence.turnsStarted > presence.turnsApplied ||
    (!isUnread && isEmpty && (turns ?? 0) > 0)
  if (!isLoading()) return
  if (needsCatchUp) await catchUpNow(m)
  void m.publishStatus()
  void m.sendUi(['read']).catch(() => undefined)
  void wakeForHeldSends(m).catch(() => undefined)
  if (tabPrs(ledger).length > 0) void m.fetchPrs(false)
}

/**
 * Brings back a saved session into a conversation that has not run yet. A fork takes only its parent's ledger.
 * A message the saved session still waited on may never arrive now, so it reads unconfirmed, and its sent record is
 * dropped. A kept record would take the arrival of the same message sent again.
 */
async function bringBack(
  m: Mod,
  saved: SavedRecord | undefined,
  isLoading: () => boolean,
  isFork = false,
): Promise<void> {
  if (!saved) return
  const loaded = upgradeSession(saved)
  const isTurnLost = !isFork && (await isRunnerGone(m, openTurn(loaded.presence)?.runner ?? null))
  let isBrought = false
  await replaceDrawn(m, s => {
    isBrought = false
    if (!isLoading() || !isBlankLedger(s.ledger)) return s
    isBrought = true

    return isFork ? forkedFrom(s, loaded) : broughtBack(s, loaded, isTurnLost)
  })
  if (isBrought && !isFork)
    await m.atoms.away.update(a => (isLoading() ? { ...a, lastActiveAt: saved.savedAt, isAway: true } : a))
}

/**
 * Only sends from the earlier process have lost their receipts. The current session still owns its queue, even
 * when the saved rows return under it.
 */
async function restore(m: Mod, saved: SavedRecord) {
  const loaded = ledgerWithoutPresses(upgradeSession(saved))
  const [{ lastActions }, now] = await Promise.all([m.atoms.session.read(), m.clock.now()])
  const pending = Object.keys(lastActions).filter(id => {
    const state = lastActions[id]?.delivery?.state
    return state === 'held' || state === 'queued'
  })
  let newIds = idsInSaved(loaded, pending)
  const change = (ui: UiState) => {
    const typed = typedWords(ui, lastActions)
    const rows = new Set([...pending, ...Object.keys(typed?.drafts ?? {}), ...Object.keys(typed?.sent ?? {})])
    newIds = idsInSaved(loaded, [...rows])
    return withTypedWords(withRowsRenamed(ui, typed, newIds), asDrafts(saved.typed, now))
  }
  const replaceRows = () => {
    discardPendingUpdates(currentOwner())
    return replaceDrawn(m, s => {
      const lastActions = withoutRowActions(s.lastActions)
      for (const [id, next] of Object.entries(newIds)) {
        const action = s.lastActions[id]
        if (action) lastActions[next] = action
      }
      const sent = s.sent.map(send => {
        const row = send.row && newIds[send.row]
        if (!row || row === send.row) return send
        const press = send.press?.id === send.row ? { ...send.press, id: row } : send.press

        return { ...send, row, press }
      })

      const presence = { ...s.presence, isUpdating: false }
      return { ...s, ledger: savedReadAgain(loaded, s.ledger, newIds), lastActions, sent, presence }
    })
  }
  await changeUiWithRows(m, change, replaceRows)
}

/** The turns the conversation ran before the mod loaded it. */
function earlierTurns(m: Mod): Promise<number | null> {
  // `$.session.turns()` reads above 0 in the conversation /clear begins, before any turn runs in it.
  return conversation.loadedBy === 'clear' ? Promise.resolve(0) : m.conversation.turns().catch(() => null)
}

export async function readAgain(m: Mod) {
  if (sessionState.isReadingAgain) return
  sessionState.isReadingAgain = true
  const id = conversation.id
  if ((await m.atoms.unreadable.read()) !== id) {
    sessionState.isReadingAgain = false
    return
  }
  await redraw(m)
  const saved = await readSaved(m.saves, id)
  if (conversation.id !== id) return
  sessionState.isReadingAgain = false
  if (saved !== null) {
    const current = (await m.atoms.session.read()).ledger
    const hasRun = current.turn !== 0 || !isBlankLedger(current)
    if (!hasRun) await bringTypedBack(m, saved.session?.typed)
    if (hasRun && saved.session) await restore(m, saved.session)
    else await bringBack(m, saved.session, () => conversation.id === id)
    await m.atoms.unreadable.update(unreadable => (unreadable === id ? null : unreadable))
    if (conversation.id !== id) return
    const { ledger } = await m.atoms.session.read()
    if ((hasRun && saved.session) || (isBlankLedger(ledger) && ((await earlierTurns(m)) ?? 0) > 0)) await catchUpNow(m)
    void m.publishStatus()
    if (tabPrs(ledger).length > 0) void m.fetchPrs(false)
    void m.sendUi(['read']).catch(() => undefined)
  }
  await redraw(m)
}

async function notePlace(m: Mod) {
  const owner = currentOwner()
  const change = await placeNow(m).catch(() => null)
  if (change && isCurrent(owner)) await m.commit(owner, change).catch(() => undefined)
}

/** The change that saves where the session runs now. Null when that folder is not known. */
export async function placeNow(m: Mod): Promise<((s: Session) => Session) | null> {
  const owner = currentOwner()
  const folder = await sessionFolder(m.commands)
  if (!folder || !isCurrent(owner)) return null
  const left = conversation.root
  conversation.root = folder
  const saved = (await m.atoms.session.read()).place?.folder ?? null

  return placeChange(m.commands, saved, left, folder)
}

/**
 * What a session.load swap is: /resume names a saved conversation, and /branch keeps the running conversation's rows,
 * each with its handle. A swap that keeps none, as /clear does, starts anew, even when it adds rows of text such as a
 * plan. A rewind names the running conversation, which keeps its id.
 */
export function switchOf(e: { id?: string; messages?: readonly { handle?: unknown }[] }): 'clear' | 'resume' | 'fork' {
  if (e.id !== undefined) return 'resume'
  return e.messages?.some(row => row.handle !== undefined) ? 'fork' : 'clear'
}

/** session.load bound the conversation `id`, after /clear, /resume or /branch. */
export async function conversationSwitched(m: Mod, id: string, source: 'clear' | 'resume' | 'fork') {
  if (mod.isOn && id !== conversation.id)
    await loadConversation(m, id, source, source === 'fork' ? (sessionState.ended?.id ?? conversation.id) : undefined)
}

/** The Claude app starts a new session in a spare folder and moves it to the project as its first prompt is sent. */
export async function sessionMoved(m: Mod) {
  const seen = conversation.root
  if (!mod.isOn || seen === '' || (await sessionFolder(m.commands)) === seen) return
  void notePlace(m)
  void isPrsTabShown(m).then(isShown => m.fetchPrs(isShown))
}
