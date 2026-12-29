import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  childrenCutOff,
  childStarted,
  childWorked,
  delegatesSettled,
  delegateSteps,
  delegateWaitsEnded,
} from '../../core/domain/children'
import { gitPlaceIn } from '../../core/domain/gh'
import type { Run } from '../../core/domain/gh'
import { delegatesInHerdr, herdrTarget } from '../../core/remote/herdr'
import { DELEGATE_UNREAD, type DelegateRead } from '../../core/remote/hc-terminals'
import { toolActivity } from '../../core/domain/catch-up-text'
import { isAgentMessage } from '../../core/domain/conversation'
import { childEnded } from '../../core/domain/status-children'
import { turnReply } from '../../core/domain/text'
import {
  cleared,
  messageTyped,
  noteActivity,
  noteCommandOutput,
  placed,
  startContext,
  cutOffTurn,
  turnEnded,
  turnStarted,
  withTypedTime,
} from '../../core/runtime/session-turns'
import { claimedStatusRefresh, needsUpdate, statusChanged } from '../../core/runtime/session-status'
import { ancestorCli, namedCli } from './cli'
import {
  endTurn,
  heardState,
  isTabOpen,
  noteHook,
  notePrompt,
  patchFiles,
  withTypedPrompts,
  withUntaggedPrompt,
} from './core'
import { DIALOG_TOOL } from './dialog-reply'
import { dialogAnswer } from './dialog-taken'
import { dialogLines, noteTurnDialogs } from './dialogs'
import { withEarlierHistory, withMissedTurns } from './history'
import { lostTurnId, turnStillSeen } from './lost-turn'
import { turnSeen } from '../../core/runtime/session-presence'
import type { ActiveTurn } from '../../types'
import { sessionStore } from './state'
import { lockedCommandStore } from '../../node-host/session-state'
import { typedSinceTurn } from '../../core/domain/presence'
import { giveBesidePrompt, heldHost, settleBesidePrompt } from './beside-prompt'
import { markArrived } from '../../core/runtime/remote-command-state'
import type { OnWrite } from './host'
import type { HerdrTerminal } from '../../node-host/herdr-terminal'
import { statePath, updateState } from './state'
import type { SessionState } from './state'
import { CODEX } from './texts'
import type { HerdrOpened } from '../../core/remote/herdr-open'
import { hookHandover } from './hook-handover'
import { removeStaleMarks, removeWaitingMark } from './waiting-mark'
import { commandAnswer, isInboxCommand, OUTSIDE_HERDR } from './inbox-command'
import { delegateCallNoted, unranDelegatesTakenBack } from './delegate-calls'
import { rolloutMeta, subagentTaskName } from './rollout-rows'
import { turnOf, turnTriggers } from './rollout-turns'
import { rolloutReads, rolloutTail } from './transcript'

export type HookInput = {
  hook_event_name: string
  session_id: string
  turn_id?: string
  /** Set when a subagent's hook fires. It carries the parent's session id. */
  agent_id?: string
  agent_type?: string
  transcript_path: string | null
  cwd?: string
  source?: string
  prompt?: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  tool_use_id?: string
  /** Set on the `apply_patch` hooks of a patch Codex took out of a shell call. It names that shell call. */
  parent_tool_use_id?: string
  /** True when Guardian reviews a recorded call. Codex runs nothing for it. */
  review_only?: boolean
  last_assistant_message?: string | null
}

/** The session with the lines of `lines` taken out of the running turn's activity. */
const withoutActivity = (s: SessionState, lines: string[]): SessionState => {
  const activity = s.turn.activity.filter(line => !lines.includes(line))

  return activity.length === s.turn.activity.length ? s : { ...s, turn: { ...s.turn, activity } }
}

/** Codex runs a shell call of `apply_patch` or `applypatch` with a patch as an `apply_patch` call of its own. */
const NAMES_PATCH = /apply_?patch/

/** The session with the line of the shell call `callId` taken out of the turn's activity. */
const withoutShellLine = (s: SessionState, callId: string | undefined): SessionState => {
  const line = callId === undefined ? undefined : s.shellLines[callId]
  if (callId === undefined || line === undefined) return s
  const { [callId]: _, ...shellLines } = s.shellLines

  return { ...withoutActivity(s, [line]), shellLines }
}

export type HookDeps = {
  dir: string
  env: NodeJS.ProcessEnv
  now: () => number
  run: Run
  /** The hook's parent process, where the search for the running codex starts. */
  parentPid: number
  /** The Codex process that runs the prompt's turn. */
  turnRunner?: () => Promise<ActiveTurn['runner']>
  startUpdate: (sessionId: string) => void
  /** Starts the Status call a hook claimed for the running turn, in a process of its own. */
  startStatusRefresh: (sessionId: string) => void
  onWrite?: OnWrite
  /** What the session's start and end do to the Herdr app terminal it runs in. Undefined outside one. */
  herdrTerminal?: HerdrTerminal
  /** Opens the inbox panel beside the Codex CLI's Herdr app terminal, or focuses the one there, for the person's mention. */
  openPanel?: () => Promise<HerdrOpened>
  /** Removes the session's summary, which scoped inboxes list. Undefined when there is no state folder. */
  removeSummary?: (sessionId: string) => Promise<void>
  /** The session that started this one, when this is a delegate session, which the inbox text beside a prompt names. */
  delegate?: (sessionId: string) => Promise<DelegateRead>
}

export async function handleHook(input: HookInput, deps: HookDeps): Promise<Record<string, unknown> | null> {
  const id = input.session_id
  const { dir, env, now } = deps
  if (!id) return null
  if (input.hook_event_name === 'SessionEnd') {
    if (existsSync(statePath(dir, id))) await updateState(dir, id, s => ({ ...s, endedAt: now() }), now)
    await Promise.all([
      deps.herdrTerminal?.end(id),
      deps.removeSummary?.(id).catch(() => undefined),
      removeWaitingMark(dir, id).catch(() => undefined),
    ])

    return null
  }
  const meta = await rolloutMeta(input.transcript_path)
  // INBOX_IN_EXEC lets a test drive a whole session through `codex exec`.
  if (!env.INBOX_IN_EXEC && meta.isNonInteractive) return null
  const store = sessionStore(dir, id, now, deps.onWrite)
  const { update: write, read } = store
  const named = namedCli(env)
  const cliPath = named ?? ((await read()).cliPath === null ? await ancestorCli(deps.run, deps.parentPid) : null)
  const withCli = (s: SessionState): SessionState => (cliPath && s.cliPath !== cliPath ? { ...s, cliPath } : s)
  // A subagent's hook names its own rollout, not the session's.
  const rolloutPath = input.agent_id ? null : input.transcript_path
  const withRollout = (s: SessionState): SessionState =>
    rolloutPath !== null && s.transcriptPath !== rolloutPath ? { ...s, transcriptPath: rolloutPath } : s
  const withHost = (s: SessionState): SessionState => withRollout(withCli(s))
  const held = heldHost(store, dir, id, now)
  await settleBesidePrompt(held, input)
  let isMarkedBehind = false
  /**
   * Makes the reads of the rollout that the history check needs before the state lock, by checking the state
   * `readBefore` gives. It returns the check to run under the lock, which reuses those reads, so it reads more only when
   * another hook changed the state in between. `tail` is the end of the rollout this hook read already. A compaction
   * start runs in the middle of a turn, so it marks nothing behind.
   */
  const readHistoryAhead = async (
    readBefore: () => Promise<SessionState>,
    tail?: string[],
  ): Promise<(s: SessionState) => Promise<SessionState>> => {
    if (rolloutPath === null) return async s => s
    const reads = rolloutReads(rolloutPath, tail)
    const check = (s: SessionState) => {
      const history = {
        dir,
        reads,
        cwd: input.cwd ?? s.root,
        currentTurnId: input.turn_id,
        canMarkBehind: input.source !== 'compact',
        isCleared: input.source === 'clear',
      }

      return heardState(s.heard) === 'none' ? withEarlierHistory(s, history) : withMissedTurns(s, history)
    }
    await check(await readBefore())

    return async s => {
      const r = await check(s)
      isMarkedBehind = r.isBehind

      return r.state
    }
  }
  const withCoveredTurn = (s: SessionState): SessionState =>
    rolloutPath !== null && input.turn_id ? { ...s, coveredTurn: input.turn_id } : s
  const commands = lockedCommandStore(dir, id, now, async () => deps.onWrite?.(await read()))
  const cli = cliPath ?? (await read()).cliPath
  const handover = hookHandover({ now, read, update: write }, { run: deps.run, cli, commands })
  const canSettleArrivals = ['PreToolUse', 'Stop'].includes(input.hook_event_name) && !input.agent_id
  if (canSettleArrivals) await handover.settle({ onlyArrivals: true })

  switch (input.hook_event_name) {
    case 'SessionStart': {
      const root = input.cwd ?? ''
      const isNewRun = input.source !== 'compact'
      const lostId = isNewRun ? await lostTurnId(await read(), rolloutPath) : null
      const isLost = (s: SessionState) => lostId !== null && s.presence.activeTurn?.id === lostId
      // Codex runs SessionStart after compacting too, in the middle of a turn.
      const endsTurn = (s: SessionState) =>
        isNewRun
          ? statusChanged(s.presence.isTurnRunning ? cutOffTurn(s, now(), isLost(s)) : turnEnded(s, null, now()), o =>
              childrenCutOff(o, now()),
            )
          : s
      const folder = rolloutPath === null ? null : meta.folder
      const [git, withHistory] = await Promise.all([
        folder === null ? null : gitPlaceIn(deps.run, folder),
        readHistoryAhead(read),
      ])
      const withPlace = (s: SessionState) => (folder === null || git === null ? s : placed(s, folder, git))
      // Another session may have labelled this terminal since, so each start labels it again.
      const unreported = ({ herdrReport: _, ...s }: SessionState): SessionState => s
      // A compact runs inside a turn, so only a start, resume or clear lets the panel open on its own again.
      const reopenable = ({ herdrPanelOpened: _, herdrPanelFailedAt: __, ...s }: SessionState): SessionState => s
      await deps.herdrTerminal?.start(id)
      const s = await write(async s =>
        noteHook(
          withHost(
            await withHistory(
              endsTurn(
                withPlace({
                  ...unreported(isNewRun ? reopenable(input.source === 'clear' ? cleared(s) : s) : s),
                  root,
                  endedAt: null,
                  ...(input.source === 'clear'
                    ? { untaggedPrompts: [], draftGeneration: (s.draftGeneration ?? 0) + 1 }
                    : {}),
                }),
              ),
            ),
          ),
          'start',
          now(),
        ),
      )
      if (isMarkedBehind) deps.startUpdate(id)

      const context = startContext(CODEX, s, input.source)

      return context ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } } : null
    }
    case 'UserPromptSubmit': {
      if (!input.agent_id && isInboxCommand(input.prompt ?? '')) {
        const opened = (await deps.openPanel?.()) ?? { isShown: false, mayBeShown: false, text: OUTSIDE_HERDR }
        if (opened.mayBeShown) await write(s => ({ ...s, herdrPanelOpened: true }))

        return commandAnswer(opened)
      }
      let notes: string[] = []
      let arrival: string | null | undefined
      const [withHistory, delegate, runner] = await Promise.all([
        readHistoryAhead(read),
        input.agent_id ? null : (deps.delegate?.(id).catch(() => DELEGATE_UNREAD) ?? null),
        input.agent_id ? null : (deps.turnRunner?.().catch(() => null) ?? null),
      ])
      // Steered input keeps the id of the turn it joins, so a prompt with another id starts a new turn, and a turn
      // that still reads as running lost its end.
      const withLostEndCutOff = (s: SessionState) => {
        const promptTurn = s.heard.promptTurns.at(-1)
        const hasLostEnd =
          !input.agent_id &&
          s.presence.isTurnRunning &&
          s.turn.person !== null &&
          input.turn_id !== undefined &&
          promptTurn !== undefined &&
          promptTurn !== input.turn_id

        return hasLostEnd ? cutOffTurn(s, now()) : s
      }
      const promptNoted = async (s: SessionState) => {
        const current = withHost(await withHistory(withLostEndCutOff(s)))

        return notePrompt(current, input.prompt ?? '', now(), delegate, input.agent_id !== undefined)
      }
      const before = withLostEndCutOff(await read())
      const pressedFirst = await giveBesidePrompt(held, input, before, (await promptNoted(before)).notes)
      await write(async s => {
        const typed = typedSinceTurn(withLostEndCutOff(s), input.prompt ?? '', now())
        const r = await promptNoted(s)
        notes = pressedFirst ? [pressedFirst, ...r.notes] : r.notes
        arrival = r.sentBy?.deliveryId
        if (input.agent_id) return r.state
        const started = noteHook(
          turnSeen(turnStarted({ ...r.state, delegateCalls: [], shellLines: {} }, now()), runner, now(), input.turn_id),
          'prompt',
          now(),
          input.turn_id,
        )
        // Codex names no source for a prompt, so a prompt no press sent is one the person typed.
        const isTyped = r.sentBy === null

        if (!isTyped) return started
        const isUntagged = !isAgentMessage(input.prompt ?? '')
        const noted = isUntagged && input.turn_id !== undefined ? withUntaggedPrompt(started, input.turn_id) : started

        return withTypedTime(messageTyped(noted, now(), input.prompt ?? ''), typed)
      })
      await markArrived(commands, arrival)
      if (!input.agent_id) await handover.settle({ currentTurnId: input.turn_id })
      if (isMarkedBehind) deps.startUpdate(id)

      return notes.length === 0
        ? null
        : { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: notes.join('\n\n') } }
    }
    case 'PreToolUse': {
      if (input.review_only) return null
      const tool = input.tool_name ?? ''
      const toolInput = input.tool_input ?? {}
      const command = typeof toolInput.command === 'string' ? toolInput.command : ''
      if (tool === 'apply_patch') {
        const files = patchFiles(command).map(f => resolve(input.cwd || '/', f))
        await write(s =>
          files.reduce(
            (x, f) => noteActivity(x, `edited ${f}`),
            withoutShellLine(withRollout(s), input.parent_tool_use_id),
          ),
        )

        return null
      }
      if (tool === DIALOG_TOOL) {
        const delegate = () => deps.delegate?.(id).catch(() => DELEGATE_UNREAD) ?? Promise.resolve(null)
        const isShown = (s: SessionState) => deps.herdrTerminal !== undefined || isTabOpen(s, now())
        const isSubagent = input.agent_id !== undefined
        const call = { questions: toolInput.questions, callId: input.tool_use_id, isSubagent, isShown, delegate }
        const update = (change: (s: SessionState) => SessionState) =>
          write(s => change(turnStillSeen(withRollout(s), now())))

        return dialogAnswer<SessionState>(call, { read, update }, now)
      }
      const line = toolActivity(tool, toolInput)
      const callId = input.tool_use_id
      const withShellLine = (s: SessionState) =>
        line !== null && callId !== undefined && NAMES_PATCH.test(command)
          ? { ...s, shellLines: { ...s.shellLines, [callId]: line } }
          : s
      const agentId = input.agent_id
      const isDelegateCommand = agentId === undefined && delegateSteps(command).length > 0
      const at = now()
      const withWork = (s: SessionState) =>
        agentId
          ? statusChanged(s, o => childWorked(o, agentId, at))
          : isDelegateCommand
            ? delegateCallNoted(s, command, at)
            : s
      const hasWork = line !== null || agentId !== undefined || isDelegateCommand
      // Only the main agent's activity is what the Status call reads mid-turn, so only it claims the call.
      const isMainActivity = line !== null && agentId === undefined
      let isClaimed = false
      // The Status call reads the turn's activity and rows, so what earlier calls that did not run added comes out first.
      const isStatusDue = isMainActivity && (await read().then(s => claimedStatusRefresh(s, now()) !== s))
      const turn = isStatusDue ? turnOf(await rolloutTail(input.transcript_path), input.turn_id) : null
      if (hasWork)
        await write(s => {
          const withoutUnran = withoutActivity(turnStillSeen(withRollout(s), at), turn?.unran ?? [])
          const kept = unranDelegatesTakenBack(withoutUnran, turn?.unranDelegates ?? [])
          const worked = withWork(line ? withShellLine(noteActivity(kept, line)) : kept)
          const claimed = isMainActivity ? claimedStatusRefresh(worked, now()) : worked
          isClaimed = claimed !== worked
          return claimed
        })
      if (isClaimed) deps.startStatusRefresh(id)

      return null
    }
    case 'PostToolUse':
      await removeStaleMarks(dir)
      return input.agent_id ? null : handover.give(input.turn_id, async () => (await deps.delegate?.(id)) ?? null)
    case 'SubagentStart': {
      const ref = input.agent_id
      if (!ref) return null
      const taskName = input.transcript_path ? await subagentTaskName(input.transcript_path) : null
      const role = input.agent_type === 'default' ? '' : input.agent_type
      const name = taskName || role || 'subagent'
      await write(s => statusChanged(s, o => childStarted(o, { ref, kind: 'subagent', name }, now())))

      return null
    }
    case 'SubagentStop': {
      const ref = input.agent_id
      if (ref) await write(s => statusChanged(s, o => childEnded(o, ref, now())))

      return null
    }
    case 'Stop': {
      const folder = input.cwd
      const before = read()
      // Herdr is asked outside the write: its run can last its whole timeout, and the server's views and presses wait
      // on the state lock.
      const [tail, git, inHerdr] = await Promise.all([
        rolloutTail(input.transcript_path),
        folder ? gitPlaceIn(deps.run, folder) : null,
        before.then(
          s => delegatesInHerdr(s.ledger.overview, deps.run, herdrTarget(env)),
          () => null,
        ),
      ])
      const { dialogs, commands, plan, texts, unran, unranDelegates } = turnOf(tail, input.turn_id)
      // Codex runs Stop without writing the rollout out first, so the rollout can lack the turn's last message.
      const reply = turnReply(texts, input.last_assistant_message ?? '')
      const withHistory = await readHistoryAhead(() => before, tail)
      const lines = dialogs.flatMap(d => dialogLines(d))
      const written = await write(async s => {
        const withLines = lines.reduce(
          (x, line) => noteActivity(x, line),
          withoutActivity(noteTurnDialogs(withHost(await withHistory(s)), dialogs), unran),
        )
        const withRan = { ...unranDelegatesTakenBack(withLines, unranDelegates), delegateCalls: [], shellLines: {} }
        const withOutput = commands.reduce((x, c) => noteCommandOutput(x, c.command, c.output), withRan)
        // A wait on a delegate holds the turn, so the delegate's turn settled by Stop, where the turn's commands are read.
        const waited = statusChanged(withOutput, o =>
          commands.reduce((x, c) => delegateWaitsEnded(x, c.command, now()), o),
        )
        const withDelegates = inHerdr ? statusChanged(waited, o => delegatesSettled(o, inHerdr, now())) : waited
        const withPlace = folder && git ? placed(withDelegates, folder, git) : withDelegates

        const ended = withCoveredTurn(
          noteHook(
            turnEnded(endTurn(withTypedPrompts(withPlace, turnTriggers(tail)), reply, now()), now()),
            'stop',
            now(),
          ),
        )

        return plan === null ? ended : { ...ended, hostTasks: plan }
      })
      if (needsUpdate(written)) deps.startUpdate(id)

      return null
    }
  }

  return null
}
