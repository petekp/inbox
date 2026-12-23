import type { HooksTrust } from '../../core/view/hooks-trust'
import { withPersonTurn } from '../../core/domain/ledger-expiry'
import { endTurn as endSessionTurn, notePrompt as notePromptIn } from '../../core/runtime/session-turns'
import { lookEndedOn, withLook } from '../../core/runtime/session-status'
import { sessionView } from '../../core/view/session-view'
import type { SentBy } from '../../core/runtime/session-turns'
import type { SessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import { NO_SYNC_INPUTS } from '../../core/view/sync-state'
import { withPressesShown } from '../../core/view/shown-press'
import type { ShownPress } from '../../core/view/shown-press'
import { answerMessage } from './dialog-reply'
import type { SyncInputs } from '../../core/view/sync-state'
import { screenTabOf } from '../../core/view/tabs'
import type { Holds } from '../../core/view/timing'
import { SETTLE_WINDOW_MS } from './settle'
import type { Heard, SessionState } from './state'
import { CODEX } from './texts'
import type { OpenHerdrAsk } from '../../core/remote/herdr-ask'
import type { DelegateRead } from '../../core/remote/hc-terminals'

const TAB_OPEN_MS = 15_000

export function isTabOpen(s: SessionState, now: number): boolean {
  return now - s.tabSeenAt < TAB_OPEN_MS
}

/**
 * A view request from the Inbox tab, which names the tab it shows, and when it last had each Status subject row on
 * screen since its last request. A look ends when the tab shows another tab, and also when requests stopped for a
 * while, since the pane was closed: it then ended when the last request came. A look starts when the tab shows the
 * Status. Each look counts the rows its requests reported.
 */
export function lookOnView(
  s: SessionState,
  shownTab: SessionState['shownTab'],
  now: number,
  rows: Record<string, number>,
): SessionState {
  const wasClosed = s.tabSeenAt > 0 && !isTabOpen(s, now)
  const closed = wasClosed ? { ...lookEndedOn(s, s.tabSeenAt, s.lookRows), lookRows: {} } : s
  const lookRows = { ...closed.lookRows }
  for (const [id, at] of Object.entries(rows)) lookRows[id] = Math.max(lookRows[id] ?? at, at)
  const isStatusShown = shownTab === 'overview'

  return { ...withLook(closed, isStatusShown, now, lookRows), lookRows: isStatusShown ? lookRows : {} }
}

/**
 * `delegate` names the session that started this one, or is null when this is not a delegate session. A prompt's hook
 * does not say who sent it, so only a press's message counts as the person's here. `withTypedTurn` counts the rest.
 */
export function notePrompt(
  s: SessionState,
  text: string,
  now: number,
  delegate: DelegateRead = null,
): { state: SessionState; notes: string[]; sentBy: SentBy | null } {
  return notePromptIn(CODEX, s, text, isTabOpen(s, now), delegate, false)
}

/** The `turn_trigger` values of a turn the person started: in the composer, by editing a message, or from a phone. */
const PERSON_TRIGGERS = new Set(['composer', 'edit_user_message', 'remote_ios'])

/**
 * The session with the turn `turnId` counted as the person's, when its prompt was no press's or agent's message and
 * the rollout's `trigger` says the person started it. A scheduled wake and a queued message name other triggers.
 */
export function withTypedTurn(s: SessionState, turnId: string | undefined, trigger: string | null): SessionState {
  const isTyped = turnId !== undefined && s.typedTurn === turnId
  const isPersonTurn = isTyped && trigger !== null && PERSON_TRIGGERS.has(trigger)

  return isPersonTurn ? { ...s, ledger: withPersonTurn(s.ledger) } : s
}

export function patchFiles(patch: string): string[] {
  return [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)]
    .map(m => (m[1] ?? '').trim())
    .filter(Boolean)
}

export function endTurn(s: SessionState, reply: string, now: number): SessionState {
  return endSessionTurn(CODEX, s, reply, isTabOpen(s, now), { tab: screenTabOf(s.shownTab) })
}

const MAX_PROMPT_TURNS = 10

export function noteHook(
  s: SessionState,
  hook: 'start' | 'prompt' | 'stop',
  now: number,
  turnId?: string,
): SessionState {
  const h = s.heard
  const heard: Heard =
    hook === 'start'
      ? { ...h, startAt: now }
      : hook === 'prompt'
        ? {
            ...h,
            promptAt: now,
            prompts: h.prompts + 1,
            promptTurns: turnId
              ? [...h.promptTurns.filter(t => t !== turnId), turnId].slice(-MAX_PROMPT_TURNS)
              : h.promptTurns,
          }
        : { ...h, stopAt: now, stops: h.stops + 1 }
  const { hooksTrust: _trust, ...ran } = s

  return { ...ran, heard }
}

/**
 * Another plugin's Stop hook can send Codex back within the same turn, so the
 * turn ids decide.
 */
function isPromptMissed(h: Heard, turnId: string | null): boolean {
  if (turnId !== null && (h.promptTurns.length > 0 || h.promptAt === null)) return !h.promptTurns.includes(turnId)

  return h.promptAt === null || (h.stopAt !== null && h.promptAt < h.stopAt)
}

/** Whether the inbox heard the turn: its Stop, which makes it the covered turn, or its prompt. */
export function isTurnHeard(s: SessionState, turnId: string): boolean {
  return turnId === s.coveredTurn || !isPromptMissed(s.heard, turnId)
}

export function noteToolCall(s: SessionState, turnId: string | null, now: number): SessionState {
  return isPromptMissed(s.heard, turnId) ? { ...s, heard: { ...s.heard, promptMissedAt: now } } : s
}

/**
 * Whether the session's hooks are running: `none` when no hook ran, `partial`
 * when SessionStart did not run but another hook did, when UserPromptSubmit
 * missed a turn since it last ran, or when it recorded two turns and Stop none,
 * so no reply reaches the inbox model.
 */
type HeardState = 'heard' | 'none' | 'partial'

export function heardState(h: Heard): HeardState {
  if (h.startAt === null && h.promptAt === null && h.stopAt === null) return 'none'
  const isMissed = h.promptMissedAt !== null && (h.promptAt === null || h.promptMissedAt >= h.promptAt)
  // Prompts in one turn, such as a steer, share its turn id. A prompt with no turn id counts on its own.
  const turns = h.promptTurns.length > 0 ? h.promptTurns.length : h.prompts

  return h.startAt === null || isMissed || (turns >= 2 && h.stops === 0) ? 'partial' : 'heard'
}

export type View = SessionView & {
  heard: HeardState
  at: number
}

/**
 * The tab sends `thread` back with each press, which reads as stale in any other session.
 * `devPage` is the address of the page the server serves now. A tab showing another page replaces itself with it.
 * Tabs open from older builds read it by this name.
 * `serverBuild` is the fingerprint build.mjs stamped into the running server. `serverLoadError` says why a newer
 * build of the server did not load. `isPluginFolderGone` says the server found no installed copy of itself, as after
 * an uninstall. `hooksTrust` says why Codex is not running the inbox's hooks, when Codex's own list of hooks names the
 * cause. `isNextBuild` says the installed copy holds `NEXT_BUILD_MARK`, which adds "next" to the version label.
 * `source` is what the server built the view from, so the tab can draw a press applied before the server answers it.
 * An older server sends none.
 */
export type TabView = View & {
  source?: ViewSource
  hooksTrust?: HooksTrust
  /** The question before the tab installs the inbox's Herdr mod, while no host has answered it. */
  herdrAsk?: OpenHerdrAsk
  thread: string
  devPage: string
  serverBuild?: string
  serverLoadError?: string
  isPluginFolderGone?: boolean
  isNextBuild?: boolean
  isFetchingPrs: boolean
  isGhMissing: boolean
}

/** The session, holds and sync inputs a view was built from with `viewOf`. */
type ViewSource = { session: SessionState; holds: Holds; inputs: SyncInputs }

export function viewOf(s: SessionState, now: number, holds: Holds = NO_HOLDS, inputs = NO_SYNC_INPUTS): View {
  return { ...sessionView(s, now, SETTLE_WINDOW_MS, holds, {}, false, inputs), heard: heardState(s.heard), at: now }
}

/** What the tab and the server apply a press with besides the session. */
const PRESS_HOST = { holdMs: SETTLE_WINDOW_MS, answerMessage }

/**
 * The server's view `v` at `now` with each of `shown` applied, built from the session the server built `v` from by
 * the reducer the server applies presses with, under `holds`, else the holds `v` was built with. The server applies
 * such a press at the time it was pressed, under the holds sent with it, so its answer draws the same view. `v` itself
 * when `shown` is empty, or when the server sent no session.
 */
export function viewWithPresses(v: TabView, shown: readonly ShownPress[], now: number, holds?: Holds): TabView {
  const source = v.source
  if (shown.length === 0 || source === undefined) return v
  const session = withPressesShown(source.session, shown, PRESS_HOST)

  return { ...v, ...viewOf(session, now, holds ?? source.holds, source.inputs) }
}

/** Whether `p` would still change the session `v` was built from, as when the server has not applied it. */
export const doesPressApply = (v: TabView, p: ShownPress): boolean =>
  v.source === undefined || withPressesShown(v.source.session, [p], PRESS_HOST) !== v.source.session
