import { linkDialogs } from '../domain/dialogs'
import { isAgentMessage } from '../domain/conversation'
import { EMPTY } from '../domain/ledger'
import { withPersonTurn } from '../domain/ledger-expiry'
import { applyExchangeUpdate, withoutNewAsks } from '../domain/ledger-update'
import { parseReply } from '../domain/reply-parse'
import type { Update } from '../domain/reply-parse'
import type { AskBelow } from '../domain/ask-match'
import type { DelegateRead } from '../remote/hc-terminals'
import { addActivity } from '../domain/catch-up-text'
import { carryText, promptNotes, screenText, START_TITLE } from '../domain/inbox-text'
import { guidanceText } from '../domain/model-text'
import type { ScreenTab } from '../domain/inbox-text'
import type { Host } from '../domain/model-text'
import type { GitPlace } from '../domain/gh'
import { linkedPrs, sessionPrs } from '../domain/pr-fetch'
import { lastHereOf, openTurn } from '../domain/presence'
import { isDismissed } from '../view/pr-views'
import { withDismissedPrsNamed, withPrsAskedBack } from '../view/pr-asked-back'
import { withArrival, withUnconfirmed } from '../view/press-reducer'
import { prRefs, replyPrRefs } from '../domain/pr-refs'
import type { Exchange, Ledger, Press, Session, TurnEnd } from '../../types'
import { NO_TURN } from '../view/session-files'
import { repliedAtTurnEnd, unsentAnswers } from '../domain/last-actions'
import { withLeftPlanChecked, withPlanLeftNote } from './agent-plan-notes'
import { noteShown, personHere } from './session-presence'

/**
 * A resumed conversation still holds the guidance from
 * its start, so it gets only where the session stands. Null when that is empty.
 */
export function startContext(host: Host, s: Session, source: string | undefined): string | null {
  const carried = carryText(s.ledger, START_TITLE, unsentAnswers(s.ledger.closed, s.lastActions))
  const parts = [source === 'resume' ? null : guidanceText(host), carried].filter((x): x is string => x !== null)

  return parts.length > 0 ? parts.join('\n\n') : null
}

/**
 * A compaction replaces the conversation with a summary, which may drop the inbox text the agent read beside earlier
 * prompts. So the next prompt carries the open items with their ids, and the recent closes, again. The closes the agent
 * read before stay noted, so that prompt lists them apart from the new ones.
 */
export function compacted<S extends Session>(s: S): S {
  return { ...s, told: { ...s.told, inbox: null } }
}

export function cleared<S extends Session>(s: S): S {
  const nextTurn = s.presence.turnsStarted + 1

  return {
    ...s,
    hostTasks: [],
    ledger: EMPTY,
    turn: NO_TURN,
    told: { inbox: null, closed: [] },
    pending: [],
    presence: {
      ...s.presence,
      ledgerState: 'current',
      hasDroppedReply: false,
      failedAttempts: 0,
      isConversationUnreadable: false,
      turnsStarted: nextTurn,
      turnsApplied: nextTurn,
      isTurnRunning: false,
      isUpdating: false,
      activeTurn: null,
      lastTurnEnd: null,
      lastHere: null,
      back: null,
    },
    lastActions: {},
    typed: null,
    stop: null,
    overviewFailure: null,
    overviewTurn: nextTurn,
    lastOverviewCallAt: null,
  }
}

/**
 * The press that sent a message that arrived, or null for a message no row press sent, and the delivery id the message
 * went out with, if it had one.
 */
export type SentBy = { press: Press | null; deliveryId?: string | null }

/**
 * Records a prompt that arrived and returns what the agent reads beside it, and the press that sent it, if one did.
 * A host that tells its own sends apart from the person's words calls the parts below instead. `delegate` names the
 * session that started this one, or is null when this is not a delegate session. `isFromPerson` and `now` are as
 * `recordPrompt` says.
 */
export function notePrompt<S extends Session>(
  host: Host,
  s: S,
  text: string,
  isOpen: boolean,
  delegate: DelegateRead,
  isFromPerson = true,
  now: number | null = null,
): { state: S; notes: string[]; sentBy: SentBy | null } {
  const matched = matchSent(s, text)
  const r = recordPrompt(
    host,
    startTurn(matched.state),
    text,
    isOpen,
    matched.sentBy,
    'prompt',
    delegate,
    isFromPerson,
    now,
  )

  return { ...r, sentBy: matched.sentBy }
}

/** `s` with the press message `text` marked arrived, as when its prompt reaches a hook. */
export function withSentArrived<S extends Session>(s: S, text: string): S {
  return matchSent(s, text).state
}

/**
 * Matches an arrived prompt to the message a press sent, by its text, since a
 * prompt's arrival carries only that.
 */
function matchSent<S extends Session>(s: S, text: string): { state: S; sentBy: SentBy | null } {
  const sameText = (a: string) => a.trim() === text.trim()
  const matchingAt = s.sent.findIndex(x => sameText(x.text))
  if (s.sent[matchingAt]?.phase === 'uncertain') return uncertainArrival(s, matchingAt, sameText)
  const matching = matchingAt >= 0 ? s.sent[matchingAt] : undefined
  // A host's own send can arrive before its delivery returns, while its record still reads attempting.
  const isMatchable =
    matching !== undefined &&
    (matching.phase === undefined ||
      matching.phase === 'accepted' ||
      (matching.phase === 'attempting' && matching.deliveryId !== null))
  const sentAt = isMatchable ? matchingAt : -1
  const sent = sentAt >= 0 ? s.sent[sentAt] : undefined
  const eligible =
    sent?.deliveryId === null
      ? Object.fromEntries(
          Object.entries(s.lastActions).filter(
            ([_id, last]) =>
              (last.delivery?.state === 'queued' || last.delivery?.state === 'unconfirmed') &&
              last.delivery.id === undefined,
          ),
        )
      : s.lastActions
  const arrived =
    sent && sent.row !== null
      ? {
          ...s.lastActions,
          ...(sent.deliveryId === null
            ? withUnconfirmed(eligible, sent.text)
            : withArrival(eligible, sent.text, sent.pressedAt ?? undefined, sent.deliveryId)),
        }
      : s.lastActions
  const lastActions = s.sent
    .slice(matchingAt + 1)
    .reduce(
      (actions, later) =>
        sameText(later.text) && later.row !== null
          ? withUnconfirmed(actions, later.text, later.pressedAt ?? undefined, later.deliveryId)
          : actions,
      arrived,
    )

  return {
    state: {
      ...s,
      lastActions,
      sent: sent ? s.sent.filter((_x, i) => i !== sentAt) : s.sent,
    },
    sentBy: sent ? { press: sent.press, deliveryId: sent.deliveryId } : null,
  }
}

/**
 * An arrival whose earliest same-text record, at `firstAt`, is an uncertain attempt. Either that message or the next
 * send with the same text may be the one that arrived, so the arrival takes both records and confirms neither, and each
 * later send with that text reads not confirmed.
 */
function uncertainArrival<S extends Session>(
  s: S,
  firstAt: number,
  sameText: (text: string) => boolean,
): { state: S; sentBy: SentBy | null } {
  const nextAt = s.sent.findIndex((x, i) => i > firstAt && sameText(x.text))
  const lastActions = s.sent
    .slice(firstAt + 1)
    .reduce(
      (actions, later) =>
        sameText(later.text) && later.row !== null
          ? withUnconfirmed(actions, later.text, later.pressedAt ?? undefined, later.deliveryId)
          : actions,
      s.lastActions,
    )

  return { state: { ...s, lastActions, sent: s.sent.filter((_x, i) => i !== firstAt && i !== nextAt) }, sentBy: null }
}

/**
 * Marks the main agent's turn as running since `at`, or since a time the host did not say. A subagent's turn does not
 * call it. A turn already running keeps the start it has.
 */
export function turnStarted<S extends Session>(s: S, at: number | null): S {
  const startedAt = s.presence.isTurnRunning ? (s.presence.turnStartedAt ?? at) : at
  const turn = s.turn.cutOff ? (({ cutOff: _cutOff, ...kept }) => kept)(s.turn) : s.turn
  const activeTurn = s.presence.isTurnRunning ? s.presence.activeTurn : null

  return {
    ...s,
    turn,
    presence: {
      ...s.presence,
      isTurnRunning: true,
      turnStartedAt: startedAt,
      ...(activeTurn === undefined ? {} : { activeTurn }),
    },
  }
}

/**
 * Marks the main agent's turn as ended at `at`, or at a time the host did not say. `clock` is the host's clock now,
 * which times a hand-off press's end when the host gave no time. `how` is how it ended, when the host can tell.
 */
export function turnEnded<S extends Session>(s: S, at: number | null, clock?: number, how?: TurnEnd['how']): S {
  const lastReplyAt = at ?? s.presence.lastReplyAt
  const endedAt = at ?? clock
  const lastTurnEnd = at === null || how === undefined ? null : { turn: s.presence.turnsStarted, at, how }
  const hasEndedBefore = !s.presence.isTurnRunning && at === null
  const end = hasEndedBefore ? {} : { activeTurn: null, lastTurnEnd }

  return {
    ...s,
    lastActions: endedAt === undefined ? s.lastActions : repliedAtTurnEnd(s.lastActions, s.presence, endedAt, how),
    presence: { ...s.presence, isTurnRunning: false, turnStartedAt: null, lastReplyAt, ...end },
  }
}

/**
 * Notes that the person sent `text`, a message they typed, at `at`. A host never calls it for one a press sent. One that
 * another agent typed into the session through Herdr is not the person's, so it changes nothing. A choice the agent made
 * since the person was last here stays unseen, since an open Status does not show that they read it. The rows that settled
 * before it fold, as `core/view/timing.ts:isSettledInPlace` says.
 */
export function messageTyped<S extends Session>(s: S, at: number, text: string): S {
  if (isAgentMessage(text)) return s
  const look = s.ledger.overview?.look ?? null
  const hereBefore = lastHereOf(s)?.at ?? -Infinity
  const here = personHere(look === null ? s : noteShown(s, look.startedAt, at, hereBefore), at)

  return { ...here, presence: { ...here.presence, lastTypedMessageAt: at } }
}

/**
 * A reload or a quit can cut off a turn's end, so at load no turn runs. A turn the agent still runs sets it again at
 * its next start. The turn keeps its words and activity, marked cut off, for a run that starts again with no prompt.
 * `isRunnerGone` says the host knows that the turn's process ended before the turn did, so the Status says the agent
 * stopped. A host that cannot tell that from a cancel leaves it out.
 */
export function cutOffTurn<S extends Session>(s: S, now: number, isRunnerGone = false): S {
  const { isTurnRunning, turnsStarted } = s.presence
  if (!isTurnRunning) return s
  const ended = turnEnded(s, null, now)
  const open = openTurn(s.presence)
  const lost = isRunnerGone && open ? { ...open, isLost: true as const } : null

  return {
    ...ended,
    turn: { ...ended.turn, cutOff: { turnsStarted, isRead: false } },
    presence: { ...ended.presence, activeTurn: lost },
  }
}

/**
 * Drops a cut-off turn's words and activity, so they never join a new prompt's. When no catch-up has read them yet,
 * marks the ledger `behind`, so one does.
 */
function withoutCutOffTurn<S extends Session>(s: S): S {
  const { cutOff } = s.turn
  if (!cutOff) return s
  const { ledgerState } = s.presence
  const isBehind = ledgerState === 'current' && !cutOff.isRead

  return { ...s, turn: NO_TURN, presence: { ...s.presence, ledgerState: isBehind ? 'behind' : ledgerState } }
}

/**
 * The session with the folder it started in, kept from the first time a host names it, and the branch and GitHub
 * repository the host read in its folder now. A repository git could not list keeps the one saved before.
 */
export function placed<S extends Session>(s: S, folder: string, git: GitPlace): S {
  const place = {
    folder: s.place?.folder || folder,
    branch: git.branch === 'HEAD' ? null : git.branch,
    repo: git.repo === undefined ? (s.place?.repo ?? null) : git.repo,
  }
  const isSame = s.place?.folder === place.folder && s.place.branch === place.branch && s.place.repo === place.repo

  return isSame ? s : { ...s, place }
}

/**
 * Counts a turn that started, and clears the stop the last turn ended with. A cut-off turn whose words a catch-up read
 * leaves them out of the new turn, which keeps only what started it.
 */
export function startTurn<S extends Session>(s: S): S {
  const turn = s.turn.cutOff?.isRead ? { ...NO_TURN, trigger: s.turn.trigger } : s.turn

  return { ...s, turn, presence: { ...s.presence, turnsStarted: s.presence.turnsStarted + 1 }, stop: null }
}

/**
 * Records a prompt's words for the turn and returns what the agent reads beside it: the questions a numbered answer
 * refers to, and the inbox when it changed. A prompt after a cut-off turn starts a turn of its own. `isFromPerson` is
 * false when the host cannot say the person sent a prompt no press sent. Only turns the person started age an open item.
 * `now` times the note `withPlanLeftNote` adds, which a caller with no clock leaves out.
 */
export function recordPrompt<S extends Session>(
  host: Host,
  current: S,
  text: string,
  isOpen: boolean,
  sentBy: SentBy | null,
  personSource: 'prompt' | 'command',
  delegate: DelegateRead,
  isFromPerson = true,
  now: number | null = null,
): { state: S; notes: string[] } {
  const s = withoutCutOffTurn(current)
  const isOwnWords = sentBy === null && !isAgentMessage(text)
  const isPersonTurn = sentBy !== null || (isFromPerson && isOwnWords)
  const counted = { ...s.ledger, turn: s.ledger.turn + 1 }
  const ledger = isPersonTurn ? withPersonTurn(counted) : counted
  const r = promptNotes(
    host,
    ledger,
    { text, isPress: sentBy !== null, isOpen },
    s.told,
    unsentAnswers(s.ledger.closed, s.lastActions),
    delegate,
  )
  const promptPerson = s.turn.person === null ? text : `${s.turn.person}\n\n${text}`
  const person = personSource === 'command' ? s.turn.person : promptPerson

  const state = {
    ...s,
    ledger,
    told: r.told,
    turn: { ...s.turn, person, trigger: null, press: sentBy?.press ?? s.turn.press },
  }

  const read = { state: isOwnWords ? withDismissedPrsNamed(state, text) : state, notes: r.notes }

  return now === null ? read : withPlanLeftNote(host, read, now)
}

export function noteActivity<S extends Session>(s: S, line: string | null): S {
  const activity = addActivity(s.turn.activity, line)
  if (activity === s.turn.activity) return s

  return { ...s, turn: { ...s.turn, activity } }
}

const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|[\w.-]+\.localhost)(?::\d+)?[^\s"'`)\]]*/g

const PR_CREATE = /\b(?:gh\s+pr|glab\s+mr)\s+create\b/

/**
 * What a finished shell command's output tells the inbox: an activity line for each local URL it printed, and, for
 * `gh pr create` or `glab mr create`, the PRs it named.
 */
export function commandFindings(command: string, output: string): { lines: string[]; prRefs: string[] } {
  return {
    lines: [...new Set(output.match(LOCAL_URL) ?? [])].map(url => `URL in output: ${url}`),
    prRefs: PR_CREATE.test(command) ? prRefs(output) : [],
  }
}

/** Links the PRs of `refs` the ledger does not track yet. Those it tracks keep their place. */
function withNewPrRefs(ledger: Ledger, refs: string[]): Ledger {
  const fresh = refs.filter(ref => !ledger.prs.includes(ref))

  return fresh.length === 0 ? ledger : { ...ledger, prs: linkedPrs(ledger.prs, fresh) }
}

/** Links the PRs of `refs`, which a `gh pr create` or `glab mr create` of this session made, and records them as made. */
export function withMadePrs(ledger: Ledger, refs: string[]): Ledger {
  const made = ledger.madePrs ?? []
  const fresh = refs.filter(ref => !made.includes(ref))
  const linked = withNewPrRefs(ledger, refs)

  return fresh.length === 0 ? linked : { ...linked, madePrs: [...made, ...fresh] }
}

/** Notes a finished shell command's findings: its activity lines, and its PRs linked to the session. */
export function noteCommandOutput<S extends Session>(s: S, command: string, output: string): S {
  const found = commandFindings(command, output)
  const noted = found.lines.reduce((x, line) => noteActivity(x, line), s)
  const ledger = withMadePrs(noted.ledger, found.prRefs)

  return ledger === noted.ledger ? noted : { ...noted, ledger }
}

/**
 * Links each PR the reply names, by `replyPrRefs`, except one the person or a fetch dismissed, so a merged PR an agent
 * mentions stays off the PRs tab. One the person dismissed comes back as `withPrsAskedBack` says. Queues the turn's
 * exchange for the inbox model, after `withLeftPlanChecked`. A turn with no reply queues nothing unless `queuesEmptyReply` is set, as for a turn
 * whose question dialog the person dismissed. `tab` names the tab the inbox shows, for the model's note on what the
 * person sees.
 */
export function endTurn<S extends Session>(
  host: Host,
  ended: S,
  reply: string,
  isOpen: boolean,
  { tab = null, queuesEmptyReply = false }: { tab?: ScreenTab | null; queuesEmptyReply?: boolean } = {},
): S {
  const s = withPrsAskedBack(ended, reply)
  const { tracked, repo } = sessionPrs(s)
  const named = replyPrRefs(
    reply,
    repo,
    tracked.map(t => t.ref),
  )
  const isKept = (ref: string) => !isDismissed(s.lastActions, ref)
  const links = named.links.filter(isKept)
  const linked = links.length > 0 ? { ...s.ledger, prs: linkedPrs(s.ledger.prs, links) } : s.ledger
  const base = {
    ...s,
    ledger: withNewPrRefs(linked, named.bare.filter(isKept)),
    turn: NO_TURN,
  }
  if (reply.trim() === '' && !queuesEmptyReply) return base
  const ex: Exchange = {
    person: s.turn.person,
    trigger: s.turn.person === null ? (s.turn.trigger ?? 'unknown') : null,
    activity: s.turn.activity,
    reply,
    turn: s.ledger.turn,
    press: s.turn.press,
    screen: screenText(host, isOpen, tab),
    tasks: s.hostTasks,
  }

  return withLeftPlanChecked({ ...base, pending: [...base.pending, { ex, turnsStarted: s.presence.turnsStarted }] })
}

/** The model's answer for `ex`, parsed. Null when there is no answer or it cannot be read. */
export function parsedReply(ex: Exchange, reply: string | null): Update | null {
  return reply === null ? null : parseReply(reply, ex)
}

/**
 * Applies the model's parsed answer for the oldest pending exchange, and drops that exchange. An answer that could not
 * be read is null: an exchange whose first update failed stays pending, marked failed, for the next update to try
 * again. The Status call's answer goes in separately, through `appliedStatus`. In a delegate session the answer adds no
 * question or task, and it adds none that repeats one of `below`, the open asks of the sessions under this one.
 */
export function applied<S extends Session>(
  s: S,
  parsed: Update | null,
  now: number,
  promptAt: number,
  isDelegate: boolean,
  below: readonly AskBelow[] = [],
): S {
  const next = s.pending[0]
  if (!next) return s
  const { ex } = next
  if (!parsed && !next.failed)
    return {
      ...s,
      pending: [{ ...next, failed: true }, ...s.pending.slice(1)],
      presence: { ...s.presence, ledgerState: 'failed', failedAttempts: s.presence.failedAttempts + 1 },
    }
  const update = parsed && isDelegate ? withoutNewAsks(parsed) : parsed
  const ledger = update ? applyExchangeUpdate(s.ledger, update, ex, now, promptAt, below) : s.ledger
  const hasDroppedReply = s.presence.hasDroppedReply || !parsed
  const isCurrent = !hasDroppedReply
  const failedAttempts = parsed ? s.presence.failedAttempts : s.presence.failedAttempts + 1

  return linkDialogs({
    ...s,
    ledger,
    pending: s.pending.slice(1),
    presence: {
      ...s.presence,
      ledgerState: isCurrent ? 'current' : 'failed',
      hasDroppedReply,
      failedAttempts: isCurrent ? 0 : failedAttempts,
      isConversationUnreadable: isCurrent ? false : s.presence.isConversationUnreadable,
      turnsApplied: Math.max(s.presence.turnsApplied, next.turnsStarted),
    },
  })
}
