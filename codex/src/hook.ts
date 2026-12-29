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
import { quietPushPaths } from '../../core/domain/quiet-push'
import { withWorkIn } from '../../core/domain/session-repos'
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
import { lastTurnEnd, turnStillSeen } from './lost-turn'
import { turnSeen } from '../../core/runtime/session-presence'
import type { ActiveTurn } from '../../types'
import type { HookInput } from './hook-input'
import { NAMES_PATCH, withoutActivity, withoutShellLine } from './shell-lines'
import { sessionStore } from './state'
import { lockedCommandStore } from '../../node-host/session-state'
import { CONTEXT_BYTES, giveBesidePrompt, heldHost, promptFacts } from './beside-prompt'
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
  const readDelegate = async () => (await deps.delegate?.(id)) ?? null
  const handover = hookHandover(held, {
    run: deps.run,
    cli,
    isInApp: named !== null,
    turnId: input.turn_id,
    readDelegate,
  })
  const canSettleArrivals = ['PreToolUse', 'Stop'].includes(input.hook_event_name) && !input.agent_id
  if (canSettleArrivals) await handover.settle({ onlyArrivals: true })

  switch (input.hook_event_name) {
    case 'SessionStart': {
      const root = input.cwd ?? ''
      const isNewRun = input.source !== 'compact'
      const lastTurn = isNewRun ? await lastTurnEnd(await read(), rolloutPath) : null
      // Codex runs SessionStart after compacting too, in the middle of a turn.
      const endsTurn = (s: SessionState) =>
        isNewRun
          ? statusChanged(
              s.presence.isTurnRunning ? cutOffTurn(s, now(), lastTurn?.isLost(s)) : turnEnded(s, null, now()),
              o => childrenCutOff(o, now()),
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
                  ...(lastTurn?.isStopped(s) ? { stopped: true as const } : {}),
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
      if (isNewRun) await handover.release()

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
      const facts = await promptFacts(input, rolloutPath)
      const typedAt = (s: SessionState) => facts.typedTime(s, now())
      const before = withLostEndCutOff(await read())
      const isReleasing = facts.isReleasing(before)
      const pressedFirst = await giveBesidePrompt(held, input, typedAt(before), (await promptNoted(before)).notes)
      await write(async s => {
        const current = withLostEndCutOff(s)
        const typed = typedAt(current)
        const isFromPerson = facts.isTyped(current)
        const stopped = facts.isStillStopped(s) || undefined
        const r = await promptNoted(s)
        notes = pressedFirst ? [pressedFirst, ...r.notes] : r.notes
        arrival = r.sentBy?.deliveryId
        if (input.agent_id) return r.state
        const started = noteHook(
          turnSeen(
            turnStarted({ ...r.state, delegateCalls: [], shellLines: {}, stopped }, now()),
            runner,
            now(),
            input.turn_id,
          ),
          'prompt',
          now(),
          input.turn_id,
        )
        if (r.sentBy !== null) return started
        const prompt = input.prompt ?? ''
        const isUntagged = !isAgentMessage(prompt)
        const noted =
          isUntagged && input.turn_id !== undefined ? withUntaggedPrompt(started, input.turn_id, prompt) : started

        return isFromPerson ? withTypedTime(messageTyped(noted, now(), prompt), typed) : noted
      })
      await markArrived(commands, arrival)
      if (!input.agent_id) await handover.settle({ currentTurnId: input.turn_id })
      const room = CONTEXT_BYTES - Buffer.byteLength(notes.join('\n\n'))
      const canGive = facts.startsTurn(before) || isReleasing
      const given = canGive ? await handover.giveBeside(room, isReleasing) : null
      if (given !== null) notes.push(given)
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
      return input.agent_id ? null : handover.give()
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
      const given = await handover.giveAtEnd()
      if (given !== null) return given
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
      const pushed = await Promise.all(
        commands.map(c => quietPushPaths(deps.run, c.command, c.output, c.folder ?? folder ?? '/')),
      )
      // Codex runs Stop without writing the rollout out first, so the rollout can lack the turn's last message.
      const reply = turnReply(texts, input.last_assistant_message ?? '')
      const withHistory = await readHistoryAhead(() => before, tail)
      const lines = dialogs.flatMap(d => dialogLines(d))
      let hasMore = false
      const written = await write(async s => {
        hasMore = await handover.hasMore(s)
        if (hasMore) return s
        const withLines = lines.reduce(
          (x, line) => noteActivity(x, line),
          withoutActivity(noteTurnDialogs(withHost(await withHistory(s)), dialogs), unran),
        )
        const withRan = { ...unranDelegatesTakenBack(withLines, unranDelegates), delegateCalls: [], shellLines: {} }
        const withOutput = commands.reduce(
          (x, c) => noteCommandOutput(x, c.command, c.output),
          withWorkIn(withRan, pushed.flat()),
        )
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
      if (hasMore) return handleHook(input, deps)
      if (needsUpdate(written)) deps.startUpdate(id)
      await handover.release()

      return null
    }
  }

  return null
}
