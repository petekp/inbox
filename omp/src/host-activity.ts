import { resolve } from 'node:path'

import { dialogActivity } from '../../core/domain/catch-up-text'
import { noteAnsweredDialog, noteDialog } from '../../core/domain/dialogs'
import { turnSeen } from '../../core/runtime/session-presence'
import { noteActivity, noteCommandOutput } from '../../core/runtime/session-turns'
import { OWN_PROCESS } from './own-process'
import { claimedStatusRefresh, statusChanged } from '../../core/runtime/session-status'
import {
  activityGate,
  childRenamed,
  childStarted,
  childWorked,
  delegatesRan,
  delegatesStarted,
  delegatesTakenBack,
  nameInWords,
  waitsOnDelegate,
} from '../../core/domain/children'
import { quietPushPaths } from '../../core/domain/quiet-push'
import { withWorkIn } from '../../core/domain/session-repos'
import { childEnded } from '../../core/domain/status-children'
import { refreshStatus } from '../../core/runtime/status-records'
import { activityOf, askOutcome, askQuestions } from './tool-calls'
import { ompAsk } from './tool-words'
import type { Dialog, SessionStatus } from '../../types'
import { isRunContinuing, isUnattended, sessionIdOf, sessionOwner } from './host-context'
import type { HostContext, OmpContext } from './host-context'
import type { SessionCalls } from './host-sessions'
import { textOfBlocks } from './omp-messages'
import { addsTabPr } from '../../core/runtime/host-prs'

type Block = { type: string; text?: string; id?: unknown; arguments?: Record<string, unknown> }

type BranchEntry = {
  id?: unknown
  type?: unknown
  message?: {
    role?: unknown
    toolName?: unknown
    toolCallId?: unknown
    content?: Block[]
    isError?: unknown
    details?: unknown
  }
}

function lastToolCall(branch: readonly BranchEntry[], id: unknown): Block | undefined {
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i]
    const blocks = entry?.type === 'message' ? entry.message?.content : undefined
    if (!Array.isArray(blocks)) continue
    const call = blocks.findLast(block => block.type === 'toolCall' && block.id === id)
    if (call) return call
  }

  return undefined
}

export function activityHandlers(context: HostContext, sessions: SessionCalls) {
  const { deps, memory } = context
  const { change, updateHostFor, fetchPrsNow, notifyChanged } = sessions

  const isActivityWorthSaving = activityGate()
  /** The label each subagent's row last took, by subagent id. */
  const labels = new Map<string, string>()

  /**
   * omp's short label for a subagent. omp 19.4 writes it with a small model after the spawn, so it first rides a
   * progress frame, and a `started` frame from a spawn or a restore carries none.
   */
  const labelOf = (description: unknown) => (typeof description === 'string' && description.trim() ? description : null)

  /**
   * omp ids a nested subagent `<parent id>.<own id>` and strips dots from an own id. Live, a grandchild's frames reach
   * only its parent's session, but a restore revives it on the main session's bus.
   */
  const isOwnSubagent = (ref: unknown): ref is string => typeof ref === 'string' && !ref.includes('.')

  const named = (o: SessionStatus | null, ref: string, label: string | null) =>
    label === null ? o : childRenamed(o, ref, label)

  const onSubagentLifecycle = async (data: unknown) => {
    const frame = data as { id?: unknown; description?: unknown; status?: unknown }
    const id = memory.framesFor
    const ref = frame.id
    if (!id || !isOwnSubagent(ref)) return
    const at = deps.now()
    const label = labelOf(frame.description)
    if (frame.status !== 'started') labels.delete(ref)
    else if (label !== null) labels.set(ref, label)
    const started = (o: SessionStatus | null) => {
      const name = label ?? o?.children.find(c => c.ref === ref)?.name ?? nameInWords(ref)
      return childStarted(o, { ref, kind: 'subagent', name }, at)
    }
    await change(id, s =>
      statusChanged(s, o => (frame.status === 'started' ? started(o) : childEnded(named(o, ref, label), ref, at))),
    ).catch(() => undefined)
  }

  const onSubagentProgress = async (data: unknown) => {
    const progress = (data as { progress?: { id?: unknown; description?: unknown } }).progress
    const ref = progress?.id
    const id = memory.framesFor
    const at = deps.now()
    if (!id || !isOwnSubagent(ref)) return
    const label = labelOf(progress?.description)
    const isNewLabel = label !== null && labels.get(ref) !== label
    if (!isNewLabel && !isActivityWorthSaving(ref, at)) return
    if (label !== null) labels.set(ref, label)
    await change(id, s => statusChanged(s, o => childWorked(named(o, ref, label), ref, at))).catch(() => undefined)
  }

  /** Each running bash call that waits on a delegate: its command, when it started, and the Status before it started. */
  const waits = new Map<string, { command: string; at: number; before: SessionStatus | null }>()

  /** Each running call's tool and input, by `toolCallId`, which an approval event does not carry. */
  const runningCalls = new Map<string, { tool: string; input: Record<string, unknown> }>()

  const onToolExecutionStart = async (
    event: { toolCallId: string; toolName: string; args: unknown },
    ctx: OmpContext,
  ) => {
    if (isUnattended(ctx)) return
    runningCalls.set(event.toolCallId, { tool: event.toolName, input: (event.args ?? {}) as Record<string, unknown> })
    if (event.toolName === 'ask') {
      const question = askQuestions((event.args ?? {}) as Record<string, unknown>)[0]?.question ?? 'A question'
      const id = sessionIdOf(ctx)
      const open = context.openDialogs.get(id) ?? []
      context.openDialogs.set(id, [...open, { kind: 'question', text: question, key: event.toolCallId }])
      if (open.length === 0) notifyChanged(id)
      return
    }
    const args = (event.args ?? {}) as Record<string, unknown>
    const command = event.toolName === 'bash' && typeof args.command === 'string' ? args.command : ''
    if (!waitsOnDelegate(command)) return
    const wait = { command, at: deps.now(), before: null as SessionStatus | null }
    waits.set(event.toolCallId, wait)
    await change(sessionIdOf(ctx), s => {
      wait.before = s.ledger.overview
      return statusChanged(s, o => delegatesStarted(o, command, wait.at))
    }).catch(() => undefined)
  }

  // A wait that ended with no tool_result never ran.
  const onToolExecutionEnd = async (event: { toolCallId: string }, ctx: OmpContext) => {
    runningCalls.delete(event.toolCallId)
    closeDialogs(sessionIdOf(ctx), dialog => dialog.key === event.toolCallId)
    const wait = waits.get(event.toolCallId)
    if (!wait) return
    waits.delete(event.toolCallId)
    const takenBack = (o: SessionStatus | null) => delegatesTakenBack(o, wait.command, wait.before, wait.at)
    await change(sessionIdOf(ctx), s => statusChanged(s, takenBack)).catch(() => undefined)
  }

  /** The entry each session's rewind aims at, from `session_before_tree` until its `session_tree`. */
  const rewindTargets = new Map<string, unknown>()

  const onSessionBeforeTree = (event: { preparation: { targetId: unknown } }, ctx: OmpContext) => {
    rewindTargets.set(sessionIdOf(ctx), event.preparation.targetId)
  }

  /**
   * From omp 19.4.9, a rewind onto an ask dialog's answer opens the dialog again. The new answer lands beside the old
   * one rather than on the rewind's target, with no tool events, and omp then resumes the run.
   */
  const onSessionTree = async (event: { newLeafId: string | null }, ctx: OmpContext) => {
    const id = sessionIdOf(ctx)
    const target = rewindTargets.get(id)
    rewindTargets.delete(id)
    if (event.newLeafId === target) return
    const branch = ctx.sessionManager.getBranch() as readonly BranchEntry[]
    const leaf = branch.at(-1)
    const result = leaf?.type === 'message' ? leaf.message : undefined
    const isNewAnswer = leaf?.id === event.newLeafId && result?.role === 'toolResult' && result.toolName === 'ask'
    if (!isNewAnswer) return
    const call = lastToolCall(branch, result.toolCallId)
    await onToolResult(
      {
        toolCallId: String(result.toolCallId),
        toolName: 'ask',
        input: call?.arguments ?? {},
        content: Array.isArray(result.content) ? result.content : [],
        isError: result.isError === true,
        details: result.details,
      },
      ctx,
    )
  }

  const onAgentEnd = (event: { willContinue?: boolean; awaitingAsyncWork?: boolean }, ctx: OmpContext) => {
    if (isUnattended(ctx) || isRunContinuing(event)) return
    runningCalls.clear()
    const id = sessionIdOf(ctx)
    if (context.openDialogs.delete(id)) notifyChanged(id)
  }

  /**
   * omp 19.4.2 and later wait on the person's approval of a call. omp awaits each handler before its dialog opens, so this
   * one only notes the dialog. A call run as a command inside `bash` raised no `tool_execution_start`, so its row says
   * what the tool does and names no file or command.
   */
  const onToolApprovalRequested = (event: { toolCallId: string; toolName: string }, ctx: OmpContext) => {
    if (isUnattended(ctx)) return
    const id = sessionIdOf(ctx)
    const call = runningCalls.get(event.toolCallId)
    const input = call?.tool === event.toolName ? call.input : {}
    const ask = ompAsk(event.toolName, input, context.serverToolOf(event.toolName))
    const open = context.openDialogs.get(id) ?? []
    context.openDialogs.set(id, [...open, { kind: 'permission', ...ask, key: event.toolCallId }])
    if (open.length === 0) notifyChanged(id)
  }

  /** The approval was answered, by the person, an extension or an abort. */
  const onToolApprovalResolved = (event: { toolCallId: string }, ctx: OmpContext) => {
    if (isUnattended(ctx)) return
    closeDialogs(sessionIdOf(ctx), dialog => dialog.kind === 'permission' && dialog.key === event.toolCallId)
  }

  /** Closes the session's open dialogs that `isClosed` names, and redraws when the first one changed. */
  function closeDialogs(id: string, isClosed: (dialog: Dialog) => boolean) {
    const open = context.openDialogs.get(id) ?? []
    const left = open.filter(dialog => !isClosed(dialog))
    if (left.length === open.length) return
    if (left.length > 0) context.openDialogs.set(id, left)
    else context.openDialogs.delete(id)
    notifyChanged(id)
  }

  const noteJob = (details: unknown) => {
    const started = details as { async?: { jobId?: string }; timeoutDisabled?: boolean } | undefined
    const jobId = started?.async?.jobId
    if (jobId === undefined) return
    if (started?.timeoutDisabled) context.lastingJobs.add(jobId)
    else context.lastingJobs.delete(jobId)
  }

  // omp raises tool_result only for a call that ran, never for one it blocked.
  const onToolResult = async (
    event: {
      toolCallId: string
      toolName: string
      input: Record<string, unknown>
      content: { type: string; text?: string }[]
      isError: boolean
      details?: unknown
    },
    ctx: OmpContext,
  ) => {
    if (isUnattended(ctx)) return
    waits.delete(event.toolCallId)
    noteJob(event.details)
    const { id, isCurrent } = sessionOwner(ctx, memory)
    const activity = activityOf(event.toolName, event.input)
    const command = event.toolName === 'bash' && typeof event.input.command === 'string' ? event.input.command : null
    if (activity || command !== null) {
      const at = deps.now()
      const output = textOfBlocks(event.content)
      const folder = resolve(ctx.cwd, typeof event.input.cwd === 'string' ? event.input.cwd : '')
      const pushed = command === null ? [] : await quietPushPaths(context.run, command, output, folder)
      let addsPr = false
      let isClaimed = false
      try {
        await change(id, s => {
          let after = noteActivity(turnSeen(s, OWN_PROCESS, at), activity)
          if (command !== null) {
            after = withWorkIn(noteCommandOutput(after, command, output), pushed)
            addsPr = addsTabPr(s, after)
            after = statusChanged(after, o => delegatesRan(o, command, at))
          }
          const claimed = activity ? claimedStatusRefresh(after, at) : after
          isClaimed = claimed !== after
          return claimed
        })
      } catch {
        return
      }
      if (!isCurrent()) return
      if (isClaimed) deps.background(refreshStatus(updateHostFor(ctx)))
      if (addsPr) fetchPrsNow(ctx)
    }
    if (event.toolName !== 'ask') return
    const outcome = askOutcome(event)
    if (!outcome) return
    const questions = askQuestions(event.input)
    const line = dialogActivity(questions, outcome)
    const endedAt = deps.now()
    await change(id, s => {
      const noted = noteActivity(s, line)
      if (outcome.kind === 'dismissed') return noteDialog(noted, null, questions)

      return outcome.kind === 'answered' ? noteAnsweredDialog(noted, questions, outcome, endedAt) : noted
    }).catch(() => undefined)
  }

  return {
    reset: () => {
      labels.clear()
      waits.clear()
      runningCalls.clear()
      rewindTargets.clear()
    },
    onSubagentLifecycle,
    onSubagentProgress,
    onToolExecutionStart,
    onToolExecutionEnd,
    onToolResult,
    onSessionBeforeTree,
    onSessionTree,
    onAgentEnd,
    onToolApprovalRequested,
    onToolApprovalResolved,
  }
}
