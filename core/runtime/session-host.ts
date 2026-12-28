import { parseReply } from '../domain/reply-parse'
import { systemText, buildPrompt } from '../domain/ledger-prompt'
import { transcriptCatchUpPrompt } from '../domain/catch-up-text'
import type { Host } from '../domain/model-text'
import type { GhRun, PrShared } from '../domain/pr-fetch'
import type { Effect } from '../view/press-reducer'
import type { AnswerMessage } from '../domain/press-messages'
import type { DelegateSession } from '../remote/hc-terminals'
import type { AskBelow } from '../domain/ask-match'
import { parsedReply, applied } from './session-turns'
import { needsCatchUp, appliedCatchUp } from './session-status'
import type { SendOutcome } from './session-presses'
import type { CommandStore } from './remote-command-state'
import type { CallKind, ProcessFailure, Session, HostTask } from '../../types'
import type { ShownElsewhere } from './host-prs'
import { askAndWriteStatus, readForStatus } from './status-records'
import { withSignInStop } from '../domain/stops'
import { askedCall, heardCall, withAnswer, withCall } from './call-record'
import type { HeardCall } from './call-record'
import type { StatusCall, StatusRecords } from './status-records'
import { withPreviewPages } from './preview-pages'
import type { SessionPreviews } from './preview-pages'

type Exclusive<T> = { acquired: true; value: T } | { acquired: false }

/** Keys that at most one run holds at a time in this process. */
export function exclusiveKeys(): {
  /** Runs `fn` unless a run already holds `key`. The hold ends when `fn` settles. */
  run<T>(key: string, fn: () => Promise<T>): Promise<Exclusive<T>>
  isHeld(key: string): boolean
} {
  const held = new Set<string>()

  return {
    run: async (key, fn) => {
      if (held.has(key)) return { acquired: false }
      held.add(key)
      try {
        return { acquired: true, value: await fn() }
      } finally {
        held.delete(key)
      }
    },
    isHeld: key => held.has(key),
  }
}

/** Keys whose runs go one after another in this process, each starting when the one before it has settled. */
export function orderedKeys(): {
  run<T>(key: string, fn: () => Promise<T>): Promise<T>
  /** True while a run for `key` is waiting or running. */
  isHeld(key: string): boolean
} {
  const tails = new Map<string, Promise<unknown>>()

  return {
    run: (key, fn) => {
      const result = (tails.get(key) ?? Promise.resolve()).then(fn)
      const tail = result.catch(() => undefined)
      tails.set(key, tail)
      void tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key)
      })

      return result
    },
    isHeld: key => tails.has(key),
  }
}

/** The kind of a catch-up's ledger call. */
export const CATCH_UP_CALL: CallKind = { call: 'ledger', reads: 'catch-up' }

/**
 * What a host knows about one model call besides its answer: the model it asked for, or null when the call ran on the
 * conversation's model, the model that answered when the host says, and why the call gave no answer. `cause` says
 * whether the call's process failed, the call ended with an error, it ended with no text, or the model refused it for
 * want of a sign-in; absent, an `error` reads as an error and none as no text. `process` is the failed process, for a
 * host that runs the call as one.
 */
export type CallReport = {
  model: string | null
  answeredBy?: string
  error?: string
  cause?: 'process' | 'error' | 'no-reply' | 'sign-in'
  process?: ProcessFailure
}

/**
 * Calls the inbox model with `system` as its system text, for the call `kind` names. Null when the call fails.
 * `report` hears about the call.
 */
export type Ask = (
  prompt: string,
  system: string,
  kind: CallKind,
  report?: (r: CallReport) => void,
) => Promise<string | null>

/** Everything a host supplies to run one session. A function here takes the members it uses. */
export type SessionHost<S extends Session> = {
  now(): number | Promise<number>
  read(): Promise<S>
  readDurable?(): Promise<S>
  /** The session's command log. A host without one runs no remote command. */
  commands?: CommandStore
  /** Changes the session under its lock. An external effect, such as a delivery, runs outside a change. */
  update(change: (s: S) => S | Promise<S>): Promise<S>
  /** Runs `fn` unless another run holds the session's per-reply update. */
  exclusive<T>(fn: () => Promise<T>): Promise<Exclusive<T>>
  /** Calls the inbox model, once for the ledger and once for the Status. Null when a call fails. */
  ask: Ask
  /** Sends a message to the agent as if the person typed it. Runs outside a change, so it may change the session itself. */
  deliver(s: S, text: string, deliveryId: string): Promise<SendOutcome>
  /** True when `deliver` returns only once the message runs, which can be a whole turn later. Until then its press reads Queued. */
  isDeliveryHeldUntilRun?: boolean
  /** Throws when `deliver` could not start. Run before a sent record is saved, so a message that cannot go leaves no record. */
  prepare?(s: S): Promise<void>
  /** Opens a link or path, copies text, or scrolls the conversation to a row. Returns why it could not, or null. */
  perform(s: S, effect: Extract<Effect, { kind: 'open' | 'copy' | 'scroll' }>): Promise<string | null>
  /**
   * Fetches the session's PRs as a press asks, and resolves once that fetch ends. A failed fetch resolves too: the
   * session's `prViews` then says why, which the press's result reads.
   */
  refreshPrs(): Promise<void>
  /**
   * Starts a fetch of the session's PRs and returns at once. It runs once any fetch running for the session ends, and
   * fetches as a poll does: a limit error stops it until the limit resets.
   */
  fetchPrsInBackground(): void
  refreshPrsIfDue?(shown: ShownElsewhere): Promise<void>
  /** Asks Herdr what the session's delegates do, at most each `HERDR_CHECK_MS`, while a look shows the Status. */
  checkDelegatesIfDue?(): Promise<void>
  gh: {
    /**
     * What every session of the host shares about GitHub, so a view one session read lately serves the others, and
     * one limit error stops them all. Absent in a host whose sessions share nothing.
     */
    shared?: {
      read(): Promise<PrShared>
      write(change: (s: PrShared) => PrShared): Promise<void>
    }
    /** The gh to run, or null when none starts. */
    find(): Promise<string | null>
    /** Drops the gh `find` kept, so the next call looks again. */
    forget(): void
    /** Runs `bin`, a gh, glab, git or ls, in the session's folder. `onUnstartable` is called when a run cannot start. */
    run(s: S, bin: string, onUnstartable: () => void): GhRun
    /** Reports whether gh was found. */
    noteMissing(isMissing: boolean): void
  }
  /** glab, which reads GitLab merge requests. `gh.run` runs the one `find` gives. */
  glab: {
    /** The glab to run, or null when none starts. */
    find(): Promise<string | null>
    /** Drops the glab `find` kept, so the next call looks again. */
    forget(): void
  }
  /** How long a closed row stays settled before the agent is told about it. */
  settleWindowMs: number
  /** A new id for a delivery. */
  newId(): string
  /** The message an answer press sends, when the agent reads answers in its own form. */
  answerMessage?: AnswerMessage
  /** The absolute path of the page template for a comparison, in the host's own folder. */
  comparePage: string
  /** Whether a background subagent's report reaches the chat, from the host's `compare-in-background` support. */
  compareInBackground: boolean
  /** Whether a remote Inbox client can send a Resume press for a stopped turn on this host. */
  supportsResume?: boolean
}

/**
 * What a host's catch-up found: the model's answer to apply, or why there is none. `heard` is what the host gave for
 * the model call, which is saved as `CallFailure` describes; null when no call ran.
 */
export type CatchUpReply =
  /**
   * `source` is the text the answer may quote code blocks from, or null when the model read the conversation itself.
   * `conversation` is the conversation the answer is checked against, as `flattenConversation` writes it, or null when
   * the host has none. `statusCall` is null when the host has nothing for the Status call to read, so it writes no
   * Status.
   */
  | {
      kind: 'reply'
      text: string
      source: string | null
      conversation: string | null
      statusCall: StatusCall | null
      heard: HeardCall | null
    }
  /** The model gave no answer. */
  | { kind: 'failed'; heard: HeardCall | null }
  /** There is no conversation to read, so the pending exchanges run instead. */
  | { kind: 'unreadable' }
  | { kind: 'superseded' }
  | { kind: 'deferred' }

export type UpdateHost<S extends Session> = Pick<SessionHost<S>, 'now' | 'read' | 'update' | 'exclusive' | 'ask'> & {
  /** The host's names, which the ledger call's system text uses. */
  names: Host
  delegate(): Promise<DelegateSession | null>
  /**
   * The open questions and tasks of the sessions under this one, as `core/remote/asks-below.ts:asksBelow` reads them.
   * An update adds no ask that repeats one of them. Absent, or when the read fails, none.
   */
  asksBelow?(): Promise<readonly AskBelow[]>
  /**
   * Has the inbox model read the whole conversation, and returns its answer for `runUpdates` to apply. Absent when
   * the host cannot read the conversation. Check `canAsk` after reading, before sending a transcript that may include a new turn.
   */
  catchUp?(s: S, canAsk: () => Promise<boolean>): Promise<CatchUpReply>
  /** The host can stop a history read at the start of a running turn. */
  canReadBeforeTurn?: boolean
  /**
   * Runs `fn` once the session's earlier Status calls have finished, so each reads the Status the one before
   * wrote. The wait is for Status calls only: the lock and the ledger calls never queue behind it.
   */
  inOrder<T>(fn: () => Promise<T>): Promise<T>
  /**
   * Keeps the Status calls running after `runUpdates` returns, so the next update starts at once. Absent: `runUpdates`
   * returns only once they have finished, as a Codex update process must stay alive until its calls end.
   */
  background?(statuses: Promise<void>): void
  /** Where a next build keeps a record of each Status call. A release build passes none, and records nothing. */
  records?: StatusRecords
  /** The session's previews pages, which an applied answer names and writes, as a tool call does. Absent: none. */
  previews?: SessionPreviews
}

/**
 * Asks the model to catch the ledger up over `conversation`, for a host that reads the conversation as text. A null
 * or empty `conversation` is unreadable. `screen` is what the person sees of the inbox.
 */
export async function askOverConversation(
  host: Pick<UpdateHost<Session>, 'ask' | 'now'>,
  names: Host,
  s: Session,
  screen: string,
  conversation: string | null,
  canAsk?: () => Promise<boolean>,
): Promise<CatchUpReply> {
  if (canAsk && !(await canAsk())) return { kind: 'superseded' }
  if (!conversation) return { kind: 'unreadable' }
  const prompt = transcriptCatchUpPrompt(s.ledger, screen, conversation)
  const heard = await heardCall(host.ask, prompt, systemText(names), CATCH_UP_CALL, () => host.now())

  return heard.text === null
    ? { kind: 'failed', heard }
    : {
        kind: 'reply',
        text: heard.text,
        source: conversation,
        conversation,
        statusCall: { exchange: { kind: 'catch-up', conversation }, ask: host.ask },
        heard,
      }
}

export async function reconcileUpdateStatus<S extends Session>(
  host: Pick<UpdateHost<S>, 'read' | 'update' | 'exclusive'>,
): Promise<S> {
  const state = await host.read()
  if (!state.presence.isUpdating) return state
  const checked = await host.exclusive(() =>
    host.update(current =>
      current.presence.isUpdating
        ? {
            ...current,
            presence: {
              ...current.presence,
              isUpdating: false,
              ledgerState: current.pending.length > 0 ? 'failed' : current.presence.ledgerState,
            },
          }
        : current,
    ),
  )
  return checked.acquired ? checked.value : state
}

/**
 * Runs the update for the session while this process holds the update lock: a catch-up over the whole conversation
 * when `needsCatchUp` says the ledger may have missed a turn and the host can read the conversation, otherwise the
 * pending exchanges, oldest first. An update started meanwhile finds the lock held and exits, so the work is read
 * again after the lock is released.
 *
 * Each update runs the ledger call first and applies its answer at once. Then the Status call runs, with the
 * Status as it stands once the earlier Status calls have written theirs, and its answer is written in a second
 * change. Status calls run one after another, apart from the lock and from `isUpdating`: no ledger call waits for
 * one. With `background`, `runUpdates` returns when the ledger work is done; without it, once every Status call has
 * finished.
 *
 * A catch-up that fails ends the run, and the next update tries it again. A conversation that cannot be read is not
 * tried again in this run. A ledger call that fails skips the Status call.
 */
export async function runUpdates<S extends Session>(host: UpdateHost<S>): Promise<void> {
  let canCatchUp = host.catchUp !== undefined
  const wantsCatchUp = (s: S) => canCatchUp && needsCatchUp(s)
  let beforeTurn = host.canReadBeforeTurn
  const canRead = (s: S) => !s.presence.isTurnRunning || beforeTurn === true
  const hasWork = (s: S) => (wantsCatchUp(s) ? canRead(s) : s.pending.length > 0)
  const writing: Promise<void>[] = []
  /** A host that cannot catch up lets an ordinary Status answer clear a saved failure. */
  const writeStatus = (after: S, call: StatusCall, tasks: HostTask[]) =>
    host.inOrder(async () =>
      askAndWriteStatus(
        host,
        await readForStatus(host),
        { ...call, isCatchUpImpossible: !canCatchUp },
        tasks,
        after.presence.turnsApplied,
      ),
    )
  const followUp = (run: Promise<void>) => {
    const settled = run.catch(() => undefined)
    if (host.background) host.background(settled)
    else writing.push(settled)
  }
  const paged = (s: S) => (host.previews ? withPreviewPages(s, host.previews.place) : s)
  let work = hasWork(await host.read())
  if (!work) return
  const isDelegate = (await host.delegate().catch(() => null)) !== null
  const readBelow = async (): Promise<readonly AskBelow[]> =>
    isDelegate || !host.asksBelow ? [] : host.asksBelow().catch(() => [])
  try {
    while (work) {
      const held = await host.exclusive(async () => {
        let needsCleanup = true
        try {
          for (;;) {
            const s = await host.update(x => {
              const active = hasWork(x)
              return active === x.presence.isUpdating ? x : { ...x, presence: { ...x.presence, isUpdating: active } }
            })
            if (!hasWork(s)) {
              needsCleanup = false
              break
            }
            if (host.catchUp && wantsCatchUp(s)) {
              const askedAt = await host.now()
              const canAsk = async () => {
                const current = await host.read()
                return (
                  current.presence.isTurnRunning === s.presence.isTurnRunning &&
                  current.presence.turnsStarted === s.presence.turnsStarted &&
                  wantsCatchUp(current)
                )
              }
              const reply = await host.catchUp(s, canAsk).catch((): CatchUpReply => ({ kind: 'failed', heard: null }))
              if (reply.kind === 'deferred') {
                if (!s.presence.isTurnRunning) return 'stop' as const
                beforeTurn = false
                continue
              }
              if (reply.kind === 'superseded') continue
              if (reply.kind === 'unreadable') {
                canCatchUp = false
                await host.update(x => ({ ...x, presence: { ...x.presence, isConversationUnreadable: true } }))
                continue
              }
              const parsed = reply.kind === 'reply' ? parseReply(reply.text, reply.source) : null
              const at = await host.now()
              const noted = (x: S) =>
                reply.heard
                  ? withSignInStop(
                      withAnswer(
                        withCall(x, CATCH_UP_CALL, reply.heard, parsed !== null, at),
                        CATCH_UP_CALL,
                        reply.heard,
                        parsed !== null,
                        at,
                        x.ledger.turn,
                      ),
                      reply.heard.report?.cause === 'sign-in',
                      at,
                    )
                  : x
              let isApplied = true
              const below = parsed ? await readBelow() : []
              const after = await host.update(x => {
                if (x.presence.turnsApplied > s.presence.turnsStarted || x.overviewTurn > s.presence.turnsStarted) {
                  isApplied = false
                  return x
                }
                const answer = parsed && {
                  update: parsed,
                  conversation: reply.kind === 'reply' ? reply.conversation : null,
                  askedAt,
                }
                return paged(appliedCatchUp(noted(x), s, answer, at, isDelegate, below))
              })
              if (!isApplied || !parsed) return 'stop' as const
              await host.previews?.write(after.ledger)
              if (reply.kind === 'reply' && reply.statusCall)
                followUp(writeStatus(after, reply.statusCall, s.hostTasks))
              continue
            }
            const next = s.pending[0]!
            const promptAt = await host.now()
            const kind = { call: 'ledger', reads: 'reply', isRetry: next.failed === true } as const
            const asked = await askedCall(host.ask, buildPrompt(s.ledger, next.ex), systemText(host.names), kind)
            const parsed = parsedReply(next.ex, asked.text)
            const below = parsed ? await readBelow() : []
            let isApplied = false as boolean
            const after = await host.update(async current => {
              const at = await host.now()
              const heard = { ...asked, startedAt: promptAt, ms: at - promptAt }
              const x = withSignInStop(
                withAnswer(
                  withCall(current, kind, heard, parsed !== null, at),
                  kind,
                  heard,
                  parsed !== null,
                  at,
                  next.ex.turn,
                ),
                asked.report?.cause === 'sign-in',
                at,
              )
              isApplied = false
              if (x.pending[0]?.turnsStarted !== next.turnsStarted || x.pending[0].ex.turn !== next.ex.turn) return x
              isApplied = parsed !== null

              return paged(applied(x, parsed, at, promptAt, isDelegate, below))
            })
            if (isApplied) {
              await host.previews?.write(after.ledger)
              followUp(
                writeStatus(after, { exchange: { kind: 'reply', exchange: next.ex }, ask: host.ask }, next.ex.tasks),
              )
            }
            if (after.pending[0]?.failed && !next.failed) return 'stop' as const
          }
        } finally {
          if (needsCleanup)
            await host.update(x =>
              x.presence.isUpdating ? { ...x, presence: { ...x.presence, isUpdating: false } } : x,
            )
        }
      })
      if (!held.acquired || held.value === 'stop') return
      work = hasWork(await host.read())
    }
  } finally {
    await Promise.all(writing)
  }
}

/** Why a host whose conversation no plugin can scroll, as in Codex and omp, refuses a scroll effect. */
export const NO_CONVERSATION_SCROLL = 'this app does not let the inbox scroll its conversation'
