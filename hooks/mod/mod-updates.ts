import type { Ledger } from '../../types'
import { heardCall, isSignInAnswered } from '../../core/runtime/call-record'
import { catchUpPrompt, transcriptCatchUpPrompt } from '../../core/domain/catch-up-text'
import { ledgerRead } from '../../core/domain/closed-answers'
import { transcriptText } from './claude'
import { callReport } from './inbox-model'
import { systemText } from '../../core/domain/ledger-prompt'
import { sharedAwayCalls } from './mod-away-shared'
import { screen } from './mod-drawn'
import { statusRecords } from './mod-engine-calls'
import { modDelegate, modSessionsBelow } from './mod-delegate'
import { askInboxModel } from './mod-host'
import type { Mod } from './mod-ports'
import { currentOwner, isCurrent, type Owner, resultsOrder } from './mod-sessions'
import { mod, viewerLeases } from './mod-state'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import { type Ask, CATCH_UP_CALL, type CatchUpReply, runUpdates } from '../../core/runtime/session-host'
import { tellAway as tellAwayWhenDue } from '../../core/runtime/away-calls'
import { claimedStatusRefresh } from '../../core/runtime/session-status'
import { noteActivity as noteTurnActivity } from '../../core/runtime/session-turns'
import { refreshStatus, type StatusCall, type StatusRecords } from '../../core/runtime/status-records'
import { modSessionPreviews } from './mod-preview-pages'
import { turnSeen } from '../../core/runtime/session-presence'
import { ownRunner } from './mod-runner'

type UpdateCalls = Pick<
  Mod,
  | 'atoms'
  | 'clock'
  | 'pane'
  | 'conversation'
  | 'model'
  | 'saves'
  | 'history'
  | 'commands'
  | 'herdr'
  | 'pluginRoot'
  | 'commit'
  | 'sendUi'
  | 'publishStatus'
  | 'syncLook'
  | 'tellAway'
  | 'lookForNamed'
  | 'hostOf'
  | 'fetchPrs'
>

const ledgerRevisions = new WeakMap<Owner, number>()

/** Try again replaces the rows a model call read, but leaves the same conversation in charge of pending sends. */
export function discardPendingUpdates(owner: Owner) {
  ledgerRevisions.set(owner, (ledgerRevisions.get(owner) ?? 0) + 1)
}

function updateHost(m: UpdateCalls, owner: Owner) {
  const host = m.hostOf(owner)
  const revision = ledgerRevisions.get(owner)
  const check = () => {
    if (revision !== ledgerRevisions.get(owner)) throw new Error('The inbox was read again.')
  }
  const update: typeof host.update = change =>
    host.update(async s => {
      check()
      const after = await change(s)
      check()
      return after
    })

  return {
    ...host,
    names: CLAUDE_CODE,
    records: recordsOf(m, owner),
    inOrder: <T>(fn: () => Promise<T>) => resultsOrder.run(owner.id, fn),
    update,
  }
}

/** Notes the main agent's activity, and runs the Status call when the running turn is due one. */
export async function noteActivity(m: UpdateCalls, line: string) {
  const owner = currentOwner()
  const now = await m.clock.now()
  let isClaimed = false
  await m
    .commit(owner, s => {
      const noted = noteTurnActivity(turnSeen(s, ownRunner(), now), line)
      const claimed = claimedStatusRefresh(noted, now)
      isClaimed = claimed !== noted
      return claimed
    })
    .catch(() => undefined)
  if (isClaimed) void refreshStatus(updateHost(m, owner)).catch(() => undefined)
}

/** Tells the person who is away, or just came back, what changed, when `tellAway` in `core/runtime` finds a call due. */
export async function tellAway(m: UpdateCalls, owner = currentOwner()): Promise<void> {
  if (owner.id === '' || !isCurrent(owner)) return
  const host = updateHost(m, owner)
  await tellAwayWhenDue({
    ...host,
    viewers: { read: async () => viewerLeases.peek(owner.id) },
    shared: sharedAwayCalls(m.saves, owner.id),
  }).catch(() => undefined)
}

function catchUpStatus(m: UpdateCalls, owner: Owner, transcript: string): StatusCall {
  return {
    exchange: { kind: 'catch-up', conversation: transcript },
    ask: async (prompt, system, _kind, report) =>
      isCurrent(owner) ? askInboxModel(m, prompt, system, 90_000, report) : null,
  }
}

/**
 * The model's answer to a catch-up over the whole conversation: from a fork of it, or from the transcript when there
 * is nothing to fork.
 */
async function catchUpReply(m: UpdateCalls, owner: Owner, canAsk: () => Promise<boolean>): Promise<CatchUpReply> {
  if (!isCurrent(owner)) return { kind: 'failed', heard: null }
  const [session, shown, transcript] = await Promise.all([
    m.atoms.session.read(),
    screen(m),
    m.conversation.messages().then(transcriptText),
  ])
  const ledger = ledgerRead(session)
  // The Status call reads the transcript.
  const statusCall = transcript ? catchUpStatus(m, owner, transcript) : null
  const forkedAt = await m.clock.now()
  if (!(await canAsk())) return { kind: 'superseded' }
  if (!isCurrent(owner)) return { kind: 'failed', heard: null }
  const forked = await m.model.fork({ prompt: catchUpPrompt(CLAUDE_CODE, ledger, shown), effort: 'low' })
  if (!isCurrent(owner)) return { kind: 'failed', heard: null }
  // A fork has nothing to read until this process sends its first request,
  // as after a resume. The model then reads the transcript instead, uncached.
  if (!forked.isAnswered && forked.reason === 'nothing-to-fork')
    return transcriptReply(m, owner, ledger, shown, transcript)
  const text = forked.isAnswered ? forked.text : null
  const heard = {
    text,
    report: callReport(forked, null),
    thrown: null,
    startedAt: forkedAt,
    ms: (await m.clock.now()) - forkedAt,
  }

  return text === null
    ? { kind: 'failed', heard }
    : { kind: 'reply', text, source: null, conversation: transcript || null, statusCall, heard }
}

/** The model's answer to a catch-up over the transcript, for a conversation with nothing to fork. */
async function transcriptReply(
  m: UpdateCalls,
  owner: Owner,
  ledger: Ledger,
  shown: string,
  transcript: string | null,
): Promise<CatchUpReply> {
  if (!transcript) return { kind: 'unreadable' }
  const statusCall = catchUpStatus(m, owner, transcript)
  const prompt = transcriptCatchUpPrompt(ledger, shown, transcript)
  const ask: Ask = (p, system, _kind, report) => askInboxModel(m, p, system, 90_000, report)
  const heard = await heardCall(ask, prompt, systemText(CLAUDE_CODE), CATCH_UP_CALL, () => m.clock.now())
  if (!isCurrent(owner)) return { kind: 'failed', heard: null }

  return heard.text === null
    ? { kind: 'failed', heard }
    : { kind: 'reply', text: heard.text, source: transcript, conversation: transcript, statusCall, heard }
}

/**
 * Marks the ledger `behind` so the next update catches up over the whole conversation, then runs it. A load calls
 * this when the ledger may have missed turns.
 */
export async function catchUpNow(m: UpdateCalls) {
  await m.commit(currentOwner(), s =>
    s.presence.ledgerState === 'current' ? { ...s, presence: { ...s.presence, ledgerState: 'behind' } } : s,
  )
  updateLedger(m)
}

/**
 * Runs the per-reply update for the conversation, one at a time: the pending exchanges, or a catch-up when the
 * ledger may have missed a turn, as after a failed update or a reload that cut one off.
 */
export function updateLedger(m: UpdateCalls) {
  const owner = currentOwner()
  const host = updateHost(m, owner)
  mod.queue = mod.queue.then(async () => {
    if (!isCurrent(owner)) return
    const previews = await modSessionPreviews(m, owner.id)
    await runUpdates({
      ...host,
      ...(previews ? { previews } : {}),
      delegate: () => modDelegate(m.herdr, m, owner.id),
      sessionsBelow: () => modSessionsBelow(m),
      catchUp: (_s, canAsk) => catchUpReply(m, owner, canAsk),
      background: statuses => void statuses,
    })
    if (!isCurrent(owner)) return
    await clearAnsweredSignIn(m, owner)
    void m.publishStatus()
  })
  // A rejected link would skip every later update, so the chain swallows it.
  mod.queue = mod.queue.catch(() => undefined)
}

/** Clears a sign-in stop once a call that started after it was set gave an answer. */
async function clearAnsweredSignIn(m: UpdateCalls, owner: Owner) {
  await m.commit(owner, s => (isSignInAnswered(s) ? { ...s, stop: null } : s))
}

function recordsOf(m: UpdateCalls, owner: Owner): StatusRecords | undefined {
  return mod.statusRecordsFolder === null ? undefined : statusRecords(m.commands, mod.statusRecordsFolder, owner)
}
