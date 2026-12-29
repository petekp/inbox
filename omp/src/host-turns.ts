import { DELEGATE_UNREAD } from '../../core/remote/hc-terminals'
import { isSameTaskList, ompTodoFromBranch } from '../../core/domain/host-tasks'
import { guidanceText } from '../../core/domain/model-text'
import { gitPlaceIn } from '../../core/domain/gh'
import type { GitPlace } from '../../core/domain/gh'
import { delegatesInHerdr } from '../../core/remote/herdr'
import {
  cleared,
  compacted,
  notePrompt,
  startTurn,
  turnStarted,
  placed,
  withoutPlace,
  cutOffTurn,
  withWorkLeft,
} from '../../core/runtime/session-turns'
import { needsUpdate, statusChanged } from '../../core/runtime/session-status'
import { delegatesSettled } from '../../core/domain/children'
import { runUpdates } from '../../core/runtime/session-host'
import { wakeAfterSettle } from '../../core/runtime/host-press'
import { turnSeen } from '../../core/runtime/session-presence'
import { OWN_PROCESS } from './own-process'
import { queueRecovery, turnCutOff } from './turn-recovery'
import { typedMessages } from './typed-messages'
import { addsTabPr } from '../../core/runtime/host-prs'
import { turnReply } from '../../core/domain/text'
import { readState } from './state'
import type { OmpState } from './state'
import { ompCommandStore } from './command-log'
import { markArrived } from '../../core/runtime/remote-command-state'
import { OMP } from './texts'
import { isDismissedAsk } from './tool-calls'
import { isRunContinuing, isUnattended, sessionIdOf, sessionOwner } from './host-context'
import type { HostContext, OmpContext } from './host-context'
import type { SessionCalls } from './host-sessions'
import { lastAssistant, stopOf, textOfBlocks, userText } from './omp-messages'
import type { Reply } from './omp-messages'
import { withdrawnSends } from './withdrawn-sends'
import type { EditorContext } from './withdrawn-sends'

export const MESSAGE_TYPE = 'inbox'

/**
 * The session placed in `cwd`, the folder omp runs it in now. omp's `/move` and `/wt` move a session to another
 * folder, and its place then starts over there.
 */
function placedAt<S extends OmpState>(s: S, cwd: string, git: GitPlace): S {
  return placed(s.place?.folder === cwd ? s : withoutPlace(s), cwd, git)
}

const begun = (s: OmpState, at: number) => turnSeen(turnStarted(s, at), OWN_PROCESS, at)

export function turnHandlers(
  context: HostContext,
  sessions: SessionCalls,
  releasePanel: (id: string, reason?: 'clear') => Promise<void>,
) {
  const { deps, dir, openPanels, prepared, run, memory, dropTools, showBand, sendNotes } = context
  const {
    change,
    endedTurn,
    hostFor,
    updateHostFor,
    reportCounts,
    reportEnded,
    prepare,
    continueFork,
    catchUpOnStart,
  } = sessions

  let noted: { id: string; prompt: string; notes: string[] } | null = null

  /**
   * The text of each assistant message in this run since the turn's prompt, in order, whether the last one finished
   * a reply, and whether it failed, which ends the turn with no reply, as at agent_end.
   */
  let agentTexts: { id: string; texts: string[]; isFinished: boolean; isFailed: boolean } | null = null

  /** The session whose run omp has open in this process. omp 19.2 drops an open run at `/new` or a switch with no `agent_end`. */
  let running: string | null = null

  /**
   * The session whose run waits on outside work, after its turn ended. When that work ends the run with no loop after
   * it, omp 19.2 sends a plain `agent_end` with the same messages, which ends no turn.
   */
  let paused: string | null = null
  /** The session whose prompt reached `before_agent_start` and has not started a run yet. */
  let prompted: string | null = null
  /** How many times each session was cleared, so a reply that ends across a `/clear` stays out of the new conversation. */
  const clears = new Map<string, number>()
  /** The folder each session ran in at its last event, so a move between turns places it again. */
  const cwds = new Map<string, string>()
  /** The sessions started in this process. A send saved before a session's first start here was cut off. */
  const startedIds = new Set<string>()
  const typed = typedMessages(context.commandNames)

  /** omp's `/move` and `/wt` move a session between turns, and announce it with a message. */
  const followMove = (ctx: OmpContext) => {
    const id = sessionIdOf(ctx)
    const cwd = ctx.cwd
    const before = cwds.get(id)
    cwds.set(id, cwd)
    if (before === undefined || before === cwd) return
    deps.background(
      gitPlaceIn(run, cwd)
        // A later move wins over an earlier one whose git read ends last.
        .then(git => change(id, s => (cwds.get(id) === cwd ? placedAt(s, cwd, git) : s)))
        .catch(() => undefined),
    )
  }

  /**
   * Counts a prompt that reached the agent: matches it to a press and returns the notes the agent is told.
   * `finishedReply` is the reply the agent finished in this run since the turn's prompt, if any. omp runs a queued
   * follow-up in the same run as the turn before it and fires agent_end once for both. So a prompt that comes after a
   * finished reply first ends the running turn with that reply, and starts a turn of its own.
   */
  async function arrive(ctx: OmpContext, id: string, text: string, finishedReply: string | null): Promise<string[]> {
    const at = deps.now()
    const update = finishedReply === null ? null : updateHostFor(ctx)
    const hostTasks = finishedReply === null ? [] : ompTodoFromBranch(ctx.sessionManager.getBranch())
    let notes: string[] = []
    let arrival: string | null | undefined
    const delegate = await context.delegate(id).catch(() => DELEGATE_UNREAD)
    const isTyped = typed.isWaiting(id)
    const beside = await typed.notesBeside(hostFor(ctx), id, text)
    const written = await change(id, s => {
      const before =
        finishedReply === null ? s : begun(endedTurn(id, s, finishedReply, at, { hostTasks, how: 'finished' }), at)
      const r = notePrompt(OMP, before, text, openPanels.has(id), delegate, isTyped, at)
      notes = r.notes
      arrival = r.sentBy?.deliveryId
      if (r.sentBy === null) typed.settled(id)

      return r.state
    })
    notes = [...beside, ...notes]
    await markArrived(
      ompCommandStore(dir, id, deps.now, () => reportCounts(id)),
      arrival,
    )
    if (update && needsUpdate(written)) deps.background(runUpdates(update))

    return notes
  }

  /** Takes the reply the agent finished in this run since the turn's prompt, if any. */
  function takeFinishedReply(id: string): string | null {
    if (agentTexts?.id !== id || !agentTexts.isFinished) return null
    const finished = agentTexts
    agentTexts = null

    return replyOf(finished)
  }

  const replyOf = ({ texts, isFailed }: { texts: string[]; isFailed: boolean }) => (isFailed ? '' : turnReply(texts))

  const start = async (ctx: OmpContext, parentFile?: string) => {
    if (isUnattended(ctx)) return dropTools()
    const id = sessionIdOf(ctx)
    const isFirstStart = !startedIds.has(id)
    context.presses.stop()
    startedIds.add(id)
    memory.session.abort()
    memory.session = new AbortController()
    const left = memory.shownId ?? undefined
    if (left) deps.background(releasePanel(left))
    memory.shownId = id
    const { isCurrent } = sessionOwner(ctx, memory)
    const cwd = ctx.cwd
    memory.framesFor = id
    memory.shownCwd = () => ctx.cwd
    cwds.set(id, ctx.cwd)
    const abandoned = running !== id ? running : null
    if (abandoned !== null) context.openDialogs.delete(abandoned)
    reportCounts(id, left === id ? undefined : left)
    const saved = await readState(dir, id).catch(() => null)
    const recovery = isFirstStart && saved ? queueRecovery(saved) : null
    if (recovery) await change(id, recovery).catch(() => undefined)
    if (!isCurrent()) return
    await continueFork(ctx, parentFile).catch(() => undefined)
    if (!isCurrent()) return
    context.presses.follow(ctx)
    if (
      saved &&
      (saved.sent.some(x => x.phase === 'attempting') ||
        saved.ledger.closed.some(c => c.how === 'done' && !c.isSentToAgent) ||
        Object.values(saved.lastActions).some(a => a.delivery?.state === 'held'))
    )
      sessions.wakeLater(ctx)
    if (abandoned !== null) {
      running = null
      if (agentTexts?.id === abandoned) agentTexts = null
      await change(abandoned, s => cutOffTurn(s, deps.now())).catch(() => undefined)
    }
    const cutOff = saved && (await turnCutOff(saved, deps.now))
    if (cutOff) await change(id, cutOff).catch(() => undefined)
    if (!isCurrent()) return
    prepare(ctx)
    showBand(ctx)
    const hostTasks = ompTodoFromBranch(ctx.sessionManager.getBranch())
    deps.background(
      gitPlaceIn(run, cwd)
        .then(git =>
          change(id, s => {
            if (!isCurrent() || cwds.get(id) !== cwd) return s
            return placedAt(isSameTaskList(s.hostTasks, hostTasks) ? s : { ...s, hostTasks }, cwd, git)
          }),
        )
        .catch(() => undefined)
        .then(() => (isCurrent() ? catchUpOnStart(ctx) : undefined)),
    )
  }

  const onSessionShutdown = async (_event: unknown, ctx: OmpContext) => {
    const id = sessionIdOf(ctx)
    const isShown = memory.shownId === id
    if (isShown) {
      memory.session.abort()
      memory.shownId = null
      memory.shownCwd = null
      memory.framesFor = null
      context.presses.stop()
    }
    context.openDialogs.delete(id)
    prepared.delete(id)
    cwds.delete(id)
    typed.forget(id)
    if (noted?.id === id) noted = null
    if (agentTexts?.id === id) agentTexts = null
    if (running === id) running = null
    if (paused === id) paused = null
    await releasePanel(id).catch(() => undefined)
    if (isShown) await reportEnded(id)
  }

  const onBeforeAgentStart = async (event: { prompt: string; systemPrompt: string[] }, ctx: OmpContext) => {
    if (isUnattended(ctx)) return
    prepare(ctx)
    const { id, isCurrent } = sessionOwner(ctx, memory)
    prompted = id
    const guidance = guidanceText(OMP)
    const systemPrompt = event.systemPrompt.includes(guidance) ? event.systemPrompt : [...event.systemPrompt, guidance]
    // omp can run this handler again for one prompt. The prompt counts once.
    if (noted?.id !== id || noted.prompt !== event.prompt) {
      noted = null
      const notes = await arrive(ctx, id, event.prompt, takeFinishedReply(id)).catch(() => null)
      if (!isCurrent()) return
      if (notes) noted = { id, prompt: event.prompt, notes }
    }
    const notes = noted?.id === id && noted.prompt === event.prompt ? noted.notes : []

    return {
      systemPrompt,
      ...(notes.length > 0
        ? {
            message: {
              customType: MESSAGE_TYPE,
              content: notes.join('\n\n'),
              display: false,
              attribution: 'agent' as const,
            },
          }
        : {}),
    }
  }

  // omp fires `input` with source `interactive` only for what the person submits in its editor. `sendUserMessage`,
  // which a press sends with, fires no `input` event.
  const onInput = async (event: { source: string; text: string }, ctx: OmpContext) => {
    if (isUnattended(ctx) || event.source !== 'interactive') return
    const id = sessionIdOf(ctx)
    const at = deps.now()
    await change(id, typed.submitted(id, event.text, at, running === id)).catch(() => undefined)
  }

  // Not before_agent_start, which can run twice for one prompt and does not run for a queued message.
  const onAgentStart = async (_event: unknown, ctx: OmpContext) => {
    if (isUnattended(ctx)) return
    const id = sessionIdOf(ctx)
    // A loop that goes on with the run's turn keeps the texts the agent wrote before it.
    if (running === id) return
    running = id
    if (paused === id) paused = null
    if (agentTexts?.id === id) agentTexts = null
    // A run that a background job's result starts has no prompt, which would have counted its turn.
    const isPrompted = prompted === id
    prompted = null
    const startedAt = deps.now()
    await change(id, s => begun(isPrompted ? s : startTurn(s), startedAt)).catch(() => undefined)
  }

  const onTurnStart = async (_event: unknown, ctx: OmpContext) => {
    noted = null
    if (isUnattended(ctx)) return
    await change(sessionIdOf(ctx), s => (s.stop ? { ...s, stop: null } : s)).catch(() => undefined)
  }

  // An assistant message with tool calls goes on working, so only one without them finishes a reply. omp 19.4.10 starts
  // a queued prompt after a failed message before the run's agent_end.
  const onMessageEnd = (event: { message: unknown }, ctx: OmpContext) => {
    const message = event.message as Reply
    if (isUnattended(ctx)) return
    followMove(ctx)
    if (message.role !== 'assistant' || !Array.isArray(message.content)) return
    const id = sessionIdOf(ctx)
    const texts = agentTexts?.id === id ? agentTexts.texts : []
    const isFailed = message.stopReason === 'error'
    const isFinished = isFailed || !message.content.some((b: { type?: unknown }) => b.type === 'toolCall')
    agentTexts = { id, texts: [...texts, textOfBlocks(message.content)], isFinished, isFailed }
  }

  /**
   * A press sent while a turn runs reaches the agent as a queued message. omp runs before_agent_start for it.
   * When that has not noted the message, its arrival is noted here, once the message starts.
   */
  const onMessageStart = async (event: { message: unknown }, ctx: OmpContext) => {
    const message = event.message as { role?: unknown; content?: unknown }
    if (isUnattended(ctx) || message.role !== 'user') return
    const { id, isCurrent } = sessionOwner(ctx, memory)
    const text = userText(message.content)
    if (text === '' || (noted?.id === id && noted.prompt === text)) return
    // Taken before the state read, since the press's own reply can finish during it.
    const finished = agentTexts?.id === id && agentTexts.isFinished ? agentTexts : null
    try {
      const isSentByPress = (await readState(dir, id)).sent.some(x => x.text.trim() === text.trim())
      if (!isSentByPress || !isCurrent()) return
      // Texts the agent wrote during the read answer this message, so they start the turn it starts.
      if (agentTexts === finished) agentTexts = null
      else if (finished && agentTexts?.id === id)
        agentTexts = { ...agentTexts, texts: agentTexts.texts.slice(finished.texts.length) }
      const notes = await arrive(ctx, id, text, finished ? replyOf(finished) : null)
      if (!isCurrent()) return
      noted = { id, prompt: text, notes }
      if (notes.length > 0) {
        sendNotes(notes)
      }
    } catch {
      return
    }
  }

  const onAgentEnd = async (
    event: { willContinue?: boolean; awaitingAsyncWork?: boolean; messages: readonly unknown[] },
    ctx: OmpContext,
  ) => {
    if (isUnattended(ctx) || isRunContinuing(event)) return
    const { id, isCurrent } = sessionOwner(ctx, memory)
    if (paused === id) {
      paused = null
      await change(id, s => withWorkLeft(s, false)).catch(() => undefined)
      return
    }
    if (running === id) running = null
    if (prompted === id) prompted = null
    if (event.awaitingAsyncWork) paused = id
    prepare(ctx)
    const texts = agentTexts?.id === id ? agentTexts.texts : []
    if (agentTexts?.id === id) agentTexts = null
    // Taken before the first wait: a `/fork` during the reply switches `ctx` to the fork before this handler ends.
    const host = hostFor(ctx)
    const updateHost = updateHostFor(ctx)
    const hostTasks = ompTodoFromBranch(ctx.sessionManager.getBranch())
    const cwd = ctx.cwd
    const clearsAtEnd = clears.get(id) ?? 0
    const last = lastAssistant(event.messages)
    const editor = last?.stopReason === 'aborted' ? (ctx as OmpContext & EditorContext) : null
    const editorAtEnd = editor?.hasUI ? editor.ui.getEditorText() : null
    let takenOut: string | null = null
    let reportWithdrawal: (() => Promise<void>) | undefined
    const stop = await stopOf(last, deps.isUsageLimit, deps.now())
    const reply = stop === null ? turnReply(texts, last ? textOfBlocks(last.content) : '') : ''
    // Escape on the ask dialog aborts the turn, so it ends with no reply text.
    const isDialogDismissed = event.messages.some(isDismissedAsk)
    const endedAt = deps.now()
    let addsPr = false
    const isCleared = () => (clears.get(id) ?? 0) !== clearsAtEnd
    // Saved before Herdr and git are asked: the person can quit meanwhile, and an open turn reads as cut off.
    const written = await change(id, s => {
      if (isCleared()) return s
      const isEditorSame = isCurrent() && editor?.ui.getEditorText() === editorAtEnd
      const taken =
        editorAtEnd !== null
          ? withdrawnSends(s, editorAtEnd, isEditorSame || takenOut !== null, host.commands)
          : { state: s, editorText: null, report: undefined }
      reportWithdrawal = taken.report
      // Taken out here, since the person can send or change the editor's text while the session is saved.
      if (isEditorSame && taken.editorText !== null && taken.editorText !== editorAtEnd) {
        takenOut = taken.editorText
        editor?.ui.setEditorText(takenOut)
      }
      const how = last?.stopReason === 'aborted' ? 'cancelled' : stop === null ? 'finished' : 'failed'
      const ended = endedTurn(id, taken.state, reply, endedAt, {
        hostTasks,
        queuesEmptyReply: isDialogDismissed,
        how,
        isWorkLeft: event.awaitingAsyncWork,
      })
      addsPr = addsTabPr(s, ended)

      return { ...ended, stop }
    }).catch(() => null)
    const canPutBack = !written && editorAtEnd !== null && takenOut !== null && isCurrent()
    if (canPutBack && editor?.ui.getEditorText() === takenOut) editor.ui.setEditorText(editorAtEnd)
    if (!written || isCleared()) return
    await reportWithdrawal?.()
    // Asked outside the change: each run can last its whole timeout, and the session's changes run one at a time.
    const [inHerdr, git] = await Promise.all([
      delegatesInHerdr(written.ledger.overview, run, deps.herdrTarget),
      gitPlaceIn(run, cwd),
    ])
    await change(id, s => {
      if (isCleared()) return s
      const settled = inHerdr ? statusChanged(s, o => delegatesSettled(o, inHerdr, endedAt)) : s
      return placedAt(settled, cwd, git)
    }).catch(() => null)
    if (isCleared()) return
    if (addsPr) host.fetchPrsInBackground()
    if (needsUpdate(written)) deps.background(runUpdates(updateHost))
    if (isCurrent()) deps.background(wakeAfterSettle(host))
  }

  /**
   * omp's `/clear`, from 18.20.1, starts a new conversation in the same session, so the rows and Status the cleared one made go,
   * as at `/clear` in Claude Code and Codex. The question history keeps the answers.
   */
  const onSessionClear = async (_event: unknown, ctx: OmpContext) => {
    if (isUnattended(ctx)) return
    const id = sessionIdOf(ctx)
    memory.session.abort()
    memory.session = new AbortController()
    clears.set(id, (clears.get(id) ?? 0) + 1)
    if (running === id) running = null
    if (paused === id) paused = null
    if (prompted === id) prompted = null
    if (noted?.id === id) noted = null
    if (agentTexts?.id === id) agentTexts = null
    typed.forget(id)
    context.openDialogs.delete(id)
    await releasePanel(id, 'clear')
    await change(id, s => ({ ...cleared(s), sent: [], heldRows: [], shownSince: null, ui: null })).catch(
      () => undefined,
    )
    showBand(ctx)
  }

  /** A compaction may drop the inbox text the agent read, so the next prompt carries the open items again. */
  const onSessionCompact = async (_event: unknown, ctx: OmpContext) => {
    if (isUnattended(ctx)) return
    await change(sessionIdOf(ctx), compacted).catch(() => undefined)
  }

  return {
    start,
    onSessionShutdown,
    onSessionClear,
    onSessionCompact,
    onBeforeAgentStart,
    onInput,
    onAgentStart,
    onTurnStart,
    onMessageEnd,
    onMessageStart,
    onAgentEnd,
  }
}
