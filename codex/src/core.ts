import { isTabOpen as isMcpTabOpen, lookOnView as mcpLookOnView } from '../../core/runtime/mcp-tab'
import type { HeardState, McpTabView } from '../../core/view/mcp-tab'
import { KEPT_PERSON_TURNS, withPersonTurn } from '../../core/domain/ledger-expiry'
import { prsPersonNamed, withPersonPrs } from '../../core/domain/session-repos'
import { endTurn as endSessionTurn, notePrompt as notePromptIn } from '../../core/runtime/session-turns'
import { withShownDialogRow } from '../../core/view/dialog-row'
import { sessionView } from '../../core/view/session-view'
import type { SentBy } from '../../core/runtime/message-moves'
import type { SessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import { NO_SYNC_INPUTS } from '../../core/view/sync-state'
import { withPressesShown } from '../../core/view/shown-press'
import type { ShownPress } from '../../core/view/shown-press'
import { answerMessage } from './dialog-reply'
import { withDialogAnswers } from './dialogs'
import { screenTabOf } from '../../core/view/tabs'
import type { Holds } from '../../core/view/timing'
import { POLL_MS, SETTLE_WINDOW_MS } from './settle'
import type { Heard, SessionState } from './state'
import { CODEX } from './texts'
import type { DelegateRead } from '../../core/remote/hc-terminals'

export function isTabOpen(s: SessionState, now: number): boolean {
  return isMcpTabOpen(s.tabSeenAt, now)
}

const TAB_IN_VIEW_MS = POLL_MS + 1500

/**
 * Whether the Inbox tab is in view, by what its page last said. A tab closed with its × stops polling without a word,
 * so what it said holds for one poll and the time that poll may run late.
 */
export function isTabInView(s: SessionState, now: number): boolean {
  return s.tabInViewAt > 0 && now - s.tabInViewAt < TAB_IN_VIEW_MS
}

const COVERED_TAB_SILENT_MS = 90_000

/**
 * The desktop app that holds an Inbox tab another app covers, or null. A hidden page may be slowed to one request a
 * minute, so a covered tab counts as closed only after a longer silence.
 */
export function coveredAppOf(s: SessionState, now: number): SessionState['tabCoveredApp'] {
  return now - s.tabSeenAt < COVERED_TAB_SILENT_MS ? s.tabCoveredApp : null
}

/**
 * A view request from the Inbox tab, which names the tab it shows, and when it last had each Status subject row on
 * screen since its last request. A look ends when the tab shows another tab, and also when requests stopped for a
 * while, since the tab was closed: it then ended when the last request came. A look starts when the tab shows the
 * Status. Each look counts the rows its requests reported. `listInput` is the person's use of the page.
 */
export function lookOnView(
  s: SessionState,
  shownTab: SessionState['shownTab'],
  now: number,
  rows: Record<string, number>,
  listInput: Holds['listInput'] = null,
): SessionState {
  return mcpLookOnView(s, shownTab, now, rows, listInput)
}

/**
 * `delegate` names the session that started this one, or is null when this is not a delegate session. A prompt's hook
 * does not say who sent it, so only a press's message counts as the person's here. `withTypedPrompts` counts the rest.
 * A subagent's prompt leaves out the note on the milestones the agent set, which the main agent reads once.
 */
export function notePrompt(
  s: SessionState,
  text: string,
  now: number,
  delegate: DelegateRead = null,
  isSubagent = false,
): { state: SessionState; notes: string[]; sentBy: SentBy | null } {
  const answered = withDialogAnswers(s, text, now)

  return notePromptIn(CODEX, answered, text, isTabOpen(s, now), delegate, false, isSubagent ? null : now)
}

/** The `turn_trigger` values of a turn the person started: in the composer, by editing a message, or from a phone. */
const PERSON_TRIGGERS = new Set(['composer', 'edit_user_message', 'remote_ios'])

export const isPersonTrigger = (trigger: string | null) => trigger !== null && PERSON_TRIGGERS.has(trigger)

/** `s` with its current ledger turn noted as the prompt `text` of the turn `turnId` that no press and no other agent sent. */
export function withUntaggedPrompt(s: SessionState, turnId: string, text: string): SessionState {
  const prs = prsPersonNamed(s, text)
  const prompt = { turnId, ledgerTurn: s.ledger.turn, ...(prs.length > 0 ? { prs } : {}) }
  const untaggedPrompts = [...s.untaggedPrompts, prompt].slice(-KEPT_PERSON_TURNS)

  return { ...s, untaggedPrompts }
}

/**
 * The session at a Stop, with each prompt `withUntaggedPrompt` noted since the last one counted as the person's when its
 * own turn's trigger in `triggers` says the person started that turn. A scheduled wake and a queued message name other
 * triggers. A prompt whose turn `triggers` lacks stays noted for the next Stop.
 */
export function withTypedPrompts(s: SessionState, triggers: ReadonlyMap<string, string | null>): SessionState {
  const untaggedPrompts = s.untaggedPrompts.filter(({ turnId }) => !triggers.has(turnId))
  const typed = s.untaggedPrompts.filter(({ turnId }) => isPersonTrigger(triggers.get(turnId) ?? null))

  return {
    ...s,
    untaggedPrompts,
    ledger: typed.reduce(
      (ledger, { ledgerTurn, prs = [] }) => withPersonPrs(withPersonTurn(ledger, ledgerTurn), prs),
      s.ledger,
    ),
  }
}

export function patchFiles(patch: string): string[] {
  return [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)]
    .map(m => (m[1] ?? '').trim())
    .filter(Boolean)
}

export function endTurn(s: SessionState, reply: string, now: number): SessionState {
  return endSessionTurn(CODEX, s, reply, isTabOpen(s, now), now, { tab: screenTabOf(s.shownTab) })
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

/** When the chat last heard one of the inbox's hooks, or -Infinity when it heard none. */
export const lastHookAt = ({ heard }: SessionState): number =>
  Math.max(...[heard.startAt, heard.promptAt, heard.stopAt].map(at => at ?? -Infinity))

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

/** Whether a turn ran since the last prompt hook with no prompt hook of its own. */
export const hasMissedPrompt = (h: Heard): boolean =>
  h.promptMissedAt !== null && (h.promptAt === null || h.promptMissedAt >= h.promptAt)

/**
 * Whether the session's hooks are running: `none` when no hook ran, `partial`
 * when SessionStart did not run but another hook did, when UserPromptSubmit
 * missed a turn since it last ran, or when it recorded two turns and Stop none,
 * so no reply reaches the inbox model.
 */
export function heardState(h: Heard): HeardState {
  if (h.startAt === null && h.promptAt === null && h.stopAt === null) return 'none'
  // Prompts in one turn, such as a steer, share its turn id. A prompt with no turn id counts on its own.
  const turns = h.promptTurns.length > 0 ? h.promptTurns.length : h.prompts

  return h.startAt === null || hasMissedPrompt(h) || (turns >= 2 && h.stops === 0) ? 'partial' : 'heard'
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
export type TabView = McpTabView<SessionState>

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
  const checkedAgainst = { ...session, lastActions: source.session.lastActions }
  const inputs = [holds ?? source.holds, {}, false, source.inputs, null, checkedAgainst] as const
  const view = sessionView(session, now, SETTLE_WINDOW_MS, ...inputs)

  return {
    ...v,
    ...withShownDialogRow(view, v),
    heard: v.heard,
    at: now,
  }
}

/** Whether `p` would still change the session `v` was built from, as when the server has not applied it. */
export const doesPressApply = (v: TabView, p: ShownPress): boolean =>
  v.source === undefined || withPressesShown(v.source.session, [p], PRESS_HOST) !== v.source.session
