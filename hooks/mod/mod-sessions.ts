import type { Away, DemoCopy, LastAction, Session } from '../../types'
import { emptySession, upgradeSession, type SavedSession } from '../../core/view/session-files'
import { pressesOf } from '../../core/domain/kept-presses'
import { sessionToolFields, TOOL_FIELDS, withSentFields } from '../../core/domain/tool-schemas'
import { recorded } from '../../core/runtime/session-presses'
import { withQueueNotConfirmed } from '../../core/runtime/message-moves'
import { withProcessGone } from '../../core/runtime/session-turns'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import type { AgentTool, SaveFailure } from '../../core/runtime/tools'
import type { DelegateSession } from '../../core/remote/hc-terminals'
import type { AnswerDoc } from '../../core/domain/earlier-answers'
import type { AskBelow } from '../../core/domain/ask-match'
import { NO_RECORD_FILES } from '../../core/domain/record-files'
import type { RecordFiles } from '../../core/domain/record-files'
import { exclusiveKeys, orderedKeys } from '../../core/runtime/session-host'
import { withDemoPresence } from '../../core/view/demo'

/** The drawn conversation's session. `revision` counts its writes, so a write computed from an older one is retried. */
export type ModSession = Session & { revision: number }

export const NO_SESSION: ModSession = { ...emptySession(), revision: 0 }
export const PRESENT: Away = { lastActiveAt: 0, isAway: false, minute: 0 }
export const READ_FAILED_TEXT = 'Could not read the inbox.'
export const AWAY_MS = 15 * 60_000
/** The conversations whose Status calls run one after another. They do not hold `queue`, so a ledger call never waits for one. */
export const resultsOrder = orderedKeys()

/** The conversation the session runs. /clear, /resume and /branch move it to another id, and each move is a new generation. */
export const conversation: { id: string; root: string; generation: number; loadedBy: LoadedBy } = {
  id: '',
  root: '',
  generation: 0,
  loadedBy: 'mod-start',
}

export type Owner = Readonly<{ id: string; generation: number }>

let owner: Owner | undefined

/** One identity per load generation, also used for its pending saves. */
export function currentOwner(): Owner {
  if (!owner || !isCurrent(owner)) owner = { id: conversation.id, generation: conversation.generation }

  return owner
}

export function isCurrent(owner: Owner): boolean {
  return owner.id === conversation.id && owner.generation === conversation.generation
}

export const MAX_TRIES = 20

/**
 * A session change that landed: the session it read and the one it wrote, whether that session is the drawn one, and
 * why it was not saved, or null when it was saved or needed no save.
 */
export type Changed = { before: Session; after: Session; isDrawn: boolean; unsaved: SaveFailure | null }

/** What a commit wrote, and why it was not saved, or null when it was saved or needed no save. */
export type Committed = { session: Session; unsaved: SaveFailure | null }

export type SavedRecord = SavedSession & { savedAt: number }

export const sessionKey = (id: string) => `s:${id}`

/** The conversations whose per-reply update runs now. */
export const updating = exclusiveKeys()

/**
 * The session a look draws: `session`, or while the sample shows, an empty session with the sample's ledger, PR views,
 * presses, turn counts, place and presence, so no failure or update state of the real session shows on the sample.
 */
export function drawnSession(
  session: Session,
  drawn: Pick<DemoCopy, 'ledger' | 'stop' | 'prViews' | 'lastActions' | 'turns' | 'collapsed'>,
  isDemo: boolean,
  now: number,
): Session {
  const { ledger, stop, prViews, lastActions, turns } = drawn
  if (!isDemo) return { ...session, ledger, stop, prViews, lastActions, presence: { ...session.presence, ...turns } }
  const sample = emptySession()
  const collapsed = drawn.collapsed ?? {}

  return withDemoPresence(
    { ...sample, ledger, stop, prViews, lastActions, collapsed, presence: { ...sample.presence, ...turns } },
    now,
  )
}

/** The `CLAUDE_CODE_ENTRYPOINT` values the desktop app gives the Claude Code sessions it starts. */
export const DESKTOP_APP_ENTRYPOINTS = ['claude-desktop', 'claude-desktop-3p']

/** An update a reload cut off reads as failed, so the next one catches up. */
export function cutOffUpdate<S extends Session>(s: S): S {
  return s.presence.isUpdating ? { ...s, presence: { ...s.presence, isUpdating: false, ledgerState: 'failed' } } : s
}

/**
 * Row presses keep only their PR records, whose rows outlive a conversation's items. They drop their `namedTurns`,
 * since the ledger that follows counts its turns anew.
 */
export function withoutRowActions(lastActions: Record<string, LastAction>): Record<string, LastAction> {
  const kept = Object.entries(lastActions).filter(([k]) => !/^[if]\d+$/.test(k))

  return Object.fromEntries(kept.map(([k, { namedTurns: _namedTurns, ...action }]) => [k, action]))
}

/**
 * The mod's answer to an inbox tool call in `s`, which asks only for fields the calling agent has. A field the main
 * agent's call gives counts as one of the conversation's from then on. A subagent gets its tools when it starts, which
 * can be a newer build's, so the fields it gives count for its own call.
 */
export function answerToolCall(
  s: Session,
  tool: AgentTool,
  input: Record<string, unknown>,
  isSubagents: boolean,
  now: number,
  delegate: DelegateSession | null,
  earlier: readonly AnswerDoc[],
  below: readonly AskBelow[] = [],
  files: RecordFiles = NO_RECORD_FILES,
) {
  const saved = sessionToolFields(s)
  const fields = withSentFields(saved, tool, input)
  const known = isSubagents || fields === saved ? s : { ...s, toolFields: fields }

  return recorded(CLAUDE_CODE, known, tool, input, now, fields, delegate, earlier, below, files)
}

/** How the mod came to load a conversation: as the mod started, or after /clear, /resume or a fork in the session. */
export type LoadedBy = 'mod-start' | 'clear' | 'resume' | 'fork'

/**
 * `drawn` with the tool fields of the conversation the mod loads. Claude Code keeps the tools of a conversation's first
 * request when it resumes on a later build, so only a conversation the mod saw start gets this build's fields: one with
 * no turns as the mod starts, or one that /clear began. A saved conversation keeps what it saved, and a fork its
 * parent's. Any other, and one an older build saved, gets 0.3.0's.
 */
export function withLoadedToolFields<S extends Session>(
  drawn: S,
  by: LoadedBy,
  saved: SavedRecord | undefined,
  parent: SavedRecord | undefined,
  turns: number | null,
): S {
  const isSeenStarting = by === 'clear' || (by === 'mod-start' && turns === 0)
  const forkFields = () => (parent ? upgradeSession(parent).toolFields : drawn.toolFields)
  const toolFields = saved
    ? upgradeSession(saved).toolFields
    : by === 'fork'
      ? forkFields()
      : isSeenStarting
        ? TOOL_FIELDS
        : null

  return toolFields === drawn.toolFields ? drawn : { ...drawn, toolFields }
}

/**
 * `loaded`, a saved session, brought back into the drawn conversation `drawn`. A message it still waited on reads
 * unconfirmed, and only the sent records of those messages stay, so a late arrival settles its row. `isTurnLost` says the process of its running turn ended before the turn did.
 */
export function broughtBack(drawn: Session, loaded: Session, isTurnLost: boolean): Session {
  // The turn and most stops belong to the process that saved them. A sign-in stop holds for every process on the
  // same login. Whether a turn runs now is this process's.
  const { isTurnRunning } = drawn.presence
  const stop = loaded.stop?.kind === 'sign-in' ? loaded.stop : null
  const saved = loaded.presence.activeTurn
  const lostTurn = saved && (isTurnLost || saved.isLost) ? { ...saved, isLost: true as const } : null

  const settled = withQueueNotConfirmed(withProcessGone(loaded))
  const isShownLost = ({ deliveryId }: Session['sent'][number]) =>
    Object.values(settled.lastActions)
      .flatMap(pressesOf)
      .some(
        ({ delivery }) => delivery?.state === 'unconfirmed' && delivery.id !== undefined && delivery.id === deliveryId,
      )

  return cutOffUpdate({
    ...settled,
    sent: settled.sent.filter(isShownLost).map(x => ({ ...x, phase: 'uncertain' as const })),
    stop,
    turn: emptySession().turn,
    presence: { ...settled.presence, isTurnRunning, activeTurn: lostTurn },
  })
}
