import type { Hook } from 'claude-code'

import type { SessionStatus } from '../../types'
import { dialogActivity, dialogQuestions, toolActivity } from '../../core/domain/catch-up-text'
import {
  childStarted,
  childWorked,
  delegatesStarted,
  delegatesTakenBack,
  delegateSteps,
  delegateWaitsEnded,
  waitsOnDelegate,
} from '../../core/domain/children'
import { dialogOutcome, TURN_BOX_TOOL, turnBoxText } from './claude'
import { noteAnsweredDialog, noteDialog } from '../../core/domain/dialogs'
import { claudeTasksAfter } from '../../core/domain/host-tasks'
import { clearingDialog, openDialog, showAskedRow } from './mod-dialogs'
import { modDelegate, modSessionsBelow } from './mod-delegate'
import { modRecordMatches } from './mod-history'
import { NO_RECORD_FILES } from '../../core/domain/record-files'
import type { Mod } from './mod-ports'
import { linkPrs, noteWorkPaths } from './mod-prs'
import { isPrsTabShown } from './mod-drawn'
import { addsTabPr } from '../../core/runtime/host-prs'
import {
  askedCalls,
  callInput,
  callKey,
  childRefOf,
  delegateWaits,
  endedAgentOf,
  endedCallRan,
  HOST_TASK_TOOLS,
  isActivityWorthSaving,
  retireChild,
  MAX_PERSON_LINES,
  spawnedBy,
  startedWorkflowOf,
  toolRecord,
  workflowTasks,
} from './mod-records'
import { modPreviewPlace, modRecordFiles, writeModPreviewPages } from './mod-preview-pages'
import { withPreviewPages } from '../../core/runtime/preview-pages'
import { answerToolCall, currentOwner, isCurrent } from './mod-sessions'
import { mod, sessionState } from './mod-state'
import { noteActivity } from './mod-updates'
import { statusChanged } from '../../core/runtime/session-status'
import { commandFindings } from '../../core/runtime/command-findings'
import { noteActivity as noteTurnActivity } from '../../core/runtime/session-turns'
import { childEnded } from '../../core/domain/status-children'
import { type AgentTool, NOT_SAVED } from '../../core/runtime/tools'
import { type ChangeSaved, shownPersonLine, type ToolAnswer, toolCallText } from '../../core/runtime/tool-answer'
import { mayRecordAsk } from '../../core/remote/asks-below'
import { loadedOwner } from './mod-load'

type ToolCallCalls = Pick<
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

type AgentSpawnEvent = Parameters<Hook<'agent.spawn'>>[1]
type ToolCallEvent = Parameters<Hook<'tool.call'>>[1]
type ToolCallNext = Parameters<Hook<'tool.call'>>[2]

/**
 * Answers a call of one of the inbox tools and saves what it changed in the loaded conversation, loading the one the
 * engine names first when a reload left none. The person sees the call's line under it, marked when the change was not
 * saved, as `shownPersonLine` says. `from` is the engine's event of the call, whose `agentId` names a subagent.
 */
export async function runTool(
  m: Mod,
  tool: AgentTool,
  input: Record<string, unknown>,
  from: { readonly tool_use_id?: string; readonly agentId?: string },
): Promise<string> {
  const toolUseId = from.tool_use_id
  const call: ToolCall = { personLine: null, saved: 'not confirmed', isSubagents: Boolean(from.agentId) }
  const text = await toolCallText(tool, () => answerTool(m, tool, input, call))
  const personLine = shownPersonLine(call.personLine, call.saved)
  if (personLine !== null && toolUseId)
    await m.atoms.personLines
      .update(lines => Object.fromEntries([...Object.entries(lines), [toolUseId, personLine]].slice(-MAX_PERSON_LINES)))
      .catch(() => undefined)

  return text
}

type ToolCall = { personLine: string | null; saved: ChangeSaved; readonly isSubagents: boolean }

async function answerTool(m: Mod, tool: AgentTool, input: Record<string, unknown>, call: ToolCall): Promise<string> {
  const owner = await loadedOwner(m)
  if (owner === null) return ''
  const [now, delegate, earlier, below, files, place] = await Promise.all([
    m.clock.now(),
    tool === 'record' ? modDelegate(m.herdr, m, owner.id) : null,
    tool === 'record' ? modRecordMatches(m.history, input) : [],
    tool === 'record' && mayRecordAsk(input) ? modSessionsBelow(m).then(b => b.asks) : [],
    tool === 'record' ? modRecordFiles(m, owner.id, input) : NO_RECORD_FILES,
    modPreviewPlace(m, owner.id).catch(() => null),
  ])
  let answer: Omit<ToolAnswer, 'ledger'> = { result: '', personLine: null }
  let addsPr = false
  const { session: saved, unsaved } = await m.commit(owner, s => {
    const r = answerToolCall(s, tool, input, call.isSubagents, now, delegate, earlier, below, files)
    answer = r
    call.personLine = r.personLine
    addsPr = addsTabPr(s, r.state)
    return withPreviewPages(r.state, place)
  })
  const failure = answer.personLine === null ? null : unsaved
  call.saved = failure === null ? 'saved' : 'not saved'
  if (place) await writeModPreviewPages(m, place, saved)
  if (addsPr) {
    const isShown = await isPrsTabShown(m)
    if (isCurrent(owner)) void m.fetchPrs(isShown)
  }

  return failure === null ? answer.result : `${answer.result} ${NOT_SAVED[failure]}`
}

export async function noteChild(
  m: ToolCallCalls,
  change: (o: SessionStatus | null, at: number) => SessionStatus | null,
  isWorthSaving: (at: number) => boolean = () => true,
) {
  const owner = currentOwner()
  const at = await m.clock.now()
  if (!isCurrent(owner) || !isWorthSaving(at)) return null
  let before: SessionStatus | null = null
  const changed = (o: SessionStatus | null) => change((before = o), at)
  await m.commit(owner, s => statusChanged(s, changed)).catch(() => undefined)

  return { before, at }
}

export async function noteAgentWork(m: ToolCallCalls, agentId: string) {
  const ref = childRefOf(agentId)
  await noteChild(
    m,
    (o, at) => childWorked(o, ref, at),
    at => isActivityWorthSaving(ref, at),
  )
}

/** A spawned agent: a subagent's child work counts as its parent's, and any other starts a child of the Status. */
export async function agentSpawned(m: ToolCallCalls, e: AgentSpawnEvent, agentId: string | undefined) {
  if (!mod.isOn || !agentId || e.isTeammate) return
  const parent = e.parentAgentId ?? (e.workflow ? e.tool_use_id : undefined)
  if (parent) {
    spawnedBy.set(agentId, parent)
    await noteAgentWork(m, agentId)

    return
  }
  await noteChild(m, (o, at) => childStarted(o, { ref: agentId, kind: 'subagent', name: e.description }, at))
}

/**
 * Runs a tool call through `next`, noting what it shows: the agent's activity, delegates and subagents it starts or
 * waits on, the PRs a command names, a question dialog, and the host's own task list.
 */
export async function toolCalled(m: ToolCallCalls, e: ToolCallEvent, next: ToolCallNext) {
  if (!mod.isOn) return next(e)
  const owner = currentOwner()
  const input = callInput(e)
  const key = callKey(String(e.tool), input)
  const activity = e.agentId ? null : toolActivity(String(e.tool), input)
  const call = { didRun: true }
  const run = async () => {
    try {
      return await clearingDialog(m, key, () => next(e))
    } finally {
      if (e.tool_use_id) askedCalls.delete(e.tool_use_id)
      await showAskedRow(m)
      call.didRun = endedCallRan(e.tool_use_id, String(e.tool))
      if (isCurrent(owner) && call.didRun && activity) await noteActivity(m, activity)
    }
  }
  if (e.agentId) {
    await noteAgentWork(m, e.agentId)
    const ran = await run()
    const hasWorked = e.tool === 'Bash' && call.didRun && isCurrent(owner)
    if (hasWorked) await noteWorkPaths(m, e.command, ran.text ?? '')

    return ran
  }
  if (String(e.tool) === TURN_BOX_TOOL) sessionState.turnBox = turnBoxText(input) ?? sessionState.turnBox
  if (e.tool === 'Bash') {
    const steps = delegateSteps(e.command)
    const isDelegateCommand = steps.length > 0
    const isWait = waitsOnDelegate(e.command)
    const started = isWait ? await noteChild(m, (o, at) => delegatesStarted(o, e.command, at)) : null
    const ran = await run()
    if (!isCurrent(owner)) return ran
    if (!call.didRun) {
      if (started) await noteChild(m, o => delegatesTakenBack(o, e.command, started.before, started.at))
      return ran
    }
    if (isDelegateCommand && !isWait) await noteChild(m, (o, at) => delegatesStarted(o, e.command, at))
    const found = commandFindings(e.command, ran.text ?? '')
    for (const line of found.lines) {
      if (!isCurrent(owner)) return ran
      await noteActivity(m, line)
    }
    if (!isCurrent(owner)) return ran
    await noteWorkPaths(m, e.command, ran.text ?? '')
    if (!isCurrent(owner)) return ran
    void linkPrs(m, found.prRefs)
    const taskId = toolRecord('Bash', ran.result)?.backgroundTaskId
    if (taskId) sessionState.turnCommands.set(taskId, e.command)
    const waitsOn = steps.filter(step => step.isWaitForEnd && !step.hasTimeLimit).map(step => step.name)
    if (taskId && isDelegateCommand) {
      for (const name of waitsOn) for (const id of [taskId, e.tool_use_id]) if (id) delegateWaits.set(id, name)
    } else if (!taskId && waitsOn.length > 0) {
      await noteChild(m, (o, at) => delegateWaitsEnded(o, e.command, at))
    }

    return ran
  }
  if (e.tool === 'TaskStop') {
    const ran = await run()
    if (call.didRun) sessionState.turnCommands.delete(String(input.task_id))

    return ran
  }
  if (e.tool === 'Agent') {
    const ran = await run()
    if (!isCurrent(owner)) return ran
    const agentId = endedAgentOf(ran.result)
    if (agentId) {
      retireChild(agentId)
      await noteChild(m, (o, at) => childEnded(o, agentId, at))
    }

    return ran
  }
  if (e.tool === 'Workflow') {
    const ran = await run()
    if (!isCurrent(owner)) return ran
    const child = startedWorkflowOf(ran.result, e.description)
    if (child) {
      if (e.tool_use_id) workflowTasks.set(e.tool_use_id, child.ref)
      await noteChild(m, (o, at) => childStarted(o, child, at))
    }

    return ran
  }
  if (e.tool === 'AskUserQuestion') {
    const questions = (Array.isArray(input.questions) ? input.questions : []) as { question?: unknown }[]
    const question = typeof questions[0]?.question === 'string' ? questions[0].question : 'A question'
    await openDialog(m, { kind: 'question', text: question, key })
    const ran = await run()
    if (!isCurrent(owner)) return ran
    const outcome = dialogOutcome(ran)
    const asked = dialogQuestions(input.questions)
    const wasDismissed = outcome.kind === 'dismissed'
    if (wasDismissed) sessionState.isDialogDismissed = true
    const line = dialogActivity(asked, outcome)
    const endedAt = await m.clock.now()
    await m
      .commit(owner, s => {
        const noted = noteTurnActivity(s, line)
        if (wasDismissed) return noteDialog(noted, null, asked)

        return outcome.kind === 'answered' ? noteAnsweredDialog(noted, asked, outcome, endedAt) : noted
      })
      .catch(() => undefined)

    return ran
  }
  if (HOST_TASK_TOOLS.has(String(e.tool))) {
    const ran = await run()
    if (!isCurrent(owner)) return ran
    const tool = String(e.tool)
    const didRun = !ran.isError && typeof ran.deny !== 'string'
    if (didRun)
      await m
        .commit(owner, s => ({
          ...s,
          hostTasks: claudeTasksAfter(s.hostTasks, tool, input, ran.text ?? null),
        }))
        .catch(() => undefined)

    return ran
  }
  return run()
}
