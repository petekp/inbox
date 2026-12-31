import { randomUUID } from 'node:crypto'
import { readdir, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { delegatesSettled } from '../../core/domain/children'
import { gitPlaceIn } from '../../core/domain/gh'
import type { Run } from '../../core/domain/gh'
import { quietPushPaths } from '../../core/domain/quiet-push'
import { withWorkIn } from '../../core/domain/session-repos'
import { delegatesInHerdr } from '../../core/remote/herdr'
import type { HerdrTarget } from '../../core/remote/herdr'
import { DELEGATE_UNREAD, type DelegateRead } from '../../core/remote/hc-terminals'
import type { HerdrOpened } from '../../core/remote/herdr-open'
import { hookPrRead } from '../../core/runtime/hook-pr-read'
import { isTabOpen } from '../../core/runtime/mcp-tab'
import { typedSinceTurn } from '../../core/domain/presence'
import { givePressedBefore, pressedBeforeRead, queuedBefore } from '../../core/runtime/pressed-before-typed'
import { markArrived } from '../../core/runtime/remote-command-state'
import { viewedTab } from '../../core/runtime/remote-viewers'
import { turnSeen } from '../../core/runtime/session-presence'
import { statusChanged } from '../../core/runtime/session-status'
import { placed } from '../../core/runtime/session-turns'
import { holdsPrPress } from '../../core/view/held-pr-press'
import { screenTabOf } from '../../core/view/tabs'
import type { ShownTab } from '../../core/view/tabs'
import { SETTLED_MS } from '../../core/view/timing'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { STATUS_REFRESH } from '../../node-host/detached-update'
import type { UpdateMode } from '../../node-host/detached-update'
import type { HerdrTerminal } from '../../node-host/herdr-terminal'
import { withLock } from '../../node-host/lock'
import { THIS_MACHINE } from '../../node-host/pid'
import { lockedCommandStore } from '../../node-host/session-state'
import { readViewers } from '../../node-host/viewer-files'
import type { Activation } from './activation'
import { LEFT_REASON } from './deliver'
import { commandAnswer, injectedSteps, isTracker, NO_TRACKER, parseHook, turnEvents } from './hook-events'
import type { HookEventName, Tracker, TurnEvent } from './hook-events'
import { appForkParent, cliForkParent, withParent } from './fork'
import type { OnWrite } from './host'
import { answerOutsideHost } from './outside-command'
import { applyTurnEvent } from './session'
import { agyStore } from './state'
import type { AgyState } from './state'
import { ANTIGRAVITY, ANTIGRAVITY_DESKTOP } from './texts'
import { compactionOf, isTurnStartedByAgy, lastReply, runningCommands, textArg } from './transcript'
import { readTranscriptSteps } from './transcript-file'
import { saveRefusedCommands, unreadIds } from './unread'

/** The hooks whose `injectSteps` agy reads. */
const NOTE_HOOKS: readonly HookEventName[] = ['SessionStart', 'PreInvocation']

/** The end of a transcript a turn's reply is read from. A longer turn reads as the replies in its last part. */
const TAIL_BYTES = 2 * 1024 * 1024

export type HookDeps = {
  dir: string
  now: () => number
  /** When this hook's process started, by default now. A turn stopped while its first hook runs is stopped after this. */
  processStartedAt?: number
  run: Run
  /** Whether this agy process runs the host, decided once per process. */
  activation: () => Promise<Activation>
  startUpdate: (sessionId: string, mode?: UpdateMode) => void
  onWrite?: OnWrite
  /** What a session's start does to the Herdr terminal agy runs in. */
  herdrTerminal?: HerdrTerminal
  /** The Herdr terminal agy runs in, where a turn's end reads how its delegates stand. */
  herdrTarget?: HerdrTarget | null
  /** Opens the inbox panel beside agy's Herdr app terminal, or focuses the one there, for the person's `/inbox`. */
  openPanel?: () => Promise<HerdrOpened>
  /** Removes a session's summary, which scoped inboxes list. */
  removeSummary?: (sessionId: string) => Promise<void>
  /** Whether a process runs, so the first hook of a process can delete the trackers of processes that ended. */
  isRunning?: (pid: number) => boolean
  /** agy CLI's data folder, whose log names a fork's parent. */
  cliDir?: string
  /** The session that started this one, when this is a delegate session, which the inbox text beside a prompt names. */
  delegate?: (sessionId: string) => Promise<DelegateRead>
  log: (text: string) => void
}

/** What one hook's events did to the session, gathered for the work that runs once the tracker's lock is free. */
type Applied = { notes: string[]; arrivals: string[]; update: 'exchange' | 'status-refresh' | 'none' }

async function readTracker(path: string): Promise<Tracker | null> {
  return readFile(path, 'utf8')
    .then(text => {
      const saved: unknown = JSON.parse(text)
      return isTracker(saved) ? saved : null
    })
    .catch(() => null)
}

/** Deletes the trackers of agy processes that no longer run. A tracker is named `<pid>-<start>.json`. */
async function pruneTrackers(folder: string, isRunning: (pid: number) => boolean): Promise<void> {
  const names = await readdir(folder).catch(() => [])
  const isEnded = (name: string) => name.endsWith('.json') && !isRunning(Number(name.split('-')[0]))
  await Promise.all(names.filter(isEnded).map(name => rm(join(folder, name), { force: true })))
}

/** A session as a start or resume leaves it: Herdr's newest report is unknown, and the panel may open on its own again. */
const unreported = ({ herdrReport: _, herdrPanelOpened: __, herdrPanelFailedAt: ___, ...s }: AgyState): AgyState => s

/**
 * One hook. Prints `{}` when the process is not the host or the payload is unreadable, which it logs. The hooks of one
 * agy process run under its tracker's lock, so their events apply in the order agy ran them, and each hook's events
 * apply to its session in one save. The reads that can be slow run before the lock, and the publishing after it.
 * In agy CLI the person's `/inbox` ends its turn before the model call, in any process: the host opens the panel once the
 * session is published, and a process that does not run the host says why it cannot. In Antigravity.app only a tool's
 * answer opens the side pane, so the turn runs and the `inbox` skill has the agent call `open_inbox`.
 */
export async function handleHook(stdin: string, deps: HookDeps): Promise<Record<string, unknown>> {
  const activation = await deps.activation()
  if (!activation.isHost) return answerOutsideHost(stdin, deps.dir, activation.why)
  const e = parseHook(stdin)
  if (e.kind === 'unreadable') {
    deps.log(`agy hook not read: ${e.why}`)
    return {}
  }
  // In agy CLI, the terminal's status reports the open dialog, and also when it closes.
  if (e.kind === 'PreToolUse' && activation.mode !== 'desktop') return {}
  const { dir, now } = deps
  const root = e.rootConversationId
  const isRootHook = e.conversationId === root
  const saved = await agyStore.readState(dir, root)
  const folder = isRootHook ? e.cwd : null
  const mayStartTurn = e.kind === 'SessionStart' || (e.kind === 'PreInvocation' && e.invocationNum === 0)
  const isEnd = e.kind === 'Stop'
  const stepsBeforeTurn = isRootHook && e.kind === 'PreInvocation' && e.invocationNum === 0 ? e.initialNumSteps : null
  const mayBeFork = stepsBeforeTurn !== null && stepsBeforeTurn > 0
  const isDesktop = activation.mode === 'desktop'
  const toldInbox = isRootHook && e.kind === 'PreInvocation' && e.invocationNum === 0 ? saved.told.inbox : null
  // A subagent's hook names the subagent's transcript, not the session's own.
  const transcriptPath = (isRootHook ? e.transcriptPath : null) ?? saved.transcriptPath
  const isCommandDone = e.kind === 'PostToolUse' && e.toolCall.name === 'run_command'
  const [git, steps, delegates, viewers, delegate, parent, pushed] = await Promise.all([
    folder !== null && (mayStartTurn || isEnd) ? gitPlaceIn(deps.run, folder) : null,
    isRootHook && (isEnd || stepsBeforeTurn !== null || toldInbox !== null)
      ? readTranscriptSteps(transcriptPath, TAIL_BYTES, deps.log)
      : null,
    isEnd && deps.herdrTarget
      ? delegatesInHerdr(saved.ledger.overview, deps.run, deps.herdrTarget).catch(() => null)
      : null,
    isRootHook ? readViewers(dir, root) : null,
    isRootHook && mayStartTurn ? (deps.delegate?.(root).catch(() => DELEGATE_UNREAD) ?? null) : null,
    mayBeFork ? (isDesktop ? appForkParent(dir, root) : cliForkParent(dir, deps.cliDir, root)) : null,
    isCommandDone && folder !== null
      ? quietPushPaths(
          deps.run,
          textArg(e.toolCall.args, 'CommandLine'),
          e.result,
          resolve(folder, textArg(e.toolCall.args, 'Cwd')),
        )
      : [],
  ])
  const prsReadAt = now()
  if (stepsBeforeTurn !== null && holdsPrPress(saved.lastActions)) {
    const store = agyStore.sessionStore(dir, root, now, async () => undefined)
    await hookPrRead({ ...store, now }, deps.run)().catch(() => undefined)
  }
  const tab = viewers ? viewedTab(viewers.leases, now()) : null
  const desktopOpen = isDesktop && isTabOpen(saved.tabSeenAt, now())
  const isOpen = tab !== null || desktopOpen
  const effectiveTab = tab !== null ? screenTabOf(tab as ShownTab) : desktopOpen ? screenTabOf(saved.shownTab) : null
  const isStartedByAgy = isTurnStartedByAgy(steps ?? [], stepsBeforeTurn, saved.turnStartStep)
  const reply = isEnd && steps ? lastReply(steps, saved.turnStartStep) : ''
  const compaction = toldInbox !== null && steps ? compactionOf(steps, toldInbox) : null
  const host = isDesktop ? ANTIGRAVITY_DESKTOP : ANTIGRAVITY
  const options = {
    isOpen,
    reply,
    ...(isEnd && steps ? { running: runningCommands(steps) } : {}),
    tab: effectiveTab,
    compaction,
    delegate,
    host,
  }
  const trackerDir = isDesktop ? join(dir, 'trackers') : join(dir, 'processes')
  const trackerPath = join(
    trackerDir,
    isDesktop ? `${activation.process}__${encodeURIComponent(root)}.json` : `${activation.process}.json`,
  )
  const applied: Applied = { notes: [], arrivals: [], update: 'none' }
  const left: { id: string; before: AgyState }[] = []
  let isCommand = false
  let isClaimedByCommand = false
  await withLock(`${trackerPath}.lock`, async () => {
    const known = await readTracker(trackerPath)
    if (known === null && deps.isRunning) await pruneTrackers(trackerDir, deps.isRunning)
    const tracker = known ?? NO_TRACKER
    const preview = turnEvents(tracker, e, {
      isTurnRunning: saved.presence.isTurnRunning,
      isStartedByAgy,
      runsCommand: isDesktop,
    }).events
    if (!isDesktop) {
      for (const event of preview) {
        if (event.kind !== 'left') continue
        const store = agyStore.sessionStore(dir, event.session, now, async () => undefined)
        await store.update(s => {
          left.push({ id: event.session, before: s })
          return applyTurnEvent(s, event, { now: now(), ...options }).state
        })
      }
    }
    const isRootChange = isRootHook && tracker.root !== root
    const isStart = isRootChange || preview.some(event => event.kind === 'started' || event.kind === 'resumed')
    // Another session may have labelled this terminal since, so each start or change of session claims it again.
    if (!isDesktop && isStart) await deps.herdrTerminal?.start(root)
    const typed = preview.find(event => event.kind === 'prompt')
    if (typed) {
      const store = agyStore.sessionStore(dir, root, now, async () => undefined)
      const held = {
        ...store,
        refreshPrs: async () => undefined,
        prsReadAt,
        commands: lockedCommandStore(dir, root, now),
        newId: randomUUID,
        settleWindowMs: SETTLED_MS,
      }
      const message = typedSinceTurn(await store.read(), typed.text, now())
      const pressedFirst = await givePressedBefore(host, held, typed.text, message)
      if (pressedFirst) {
        await pressedBeforeRead(held, pressedFirst.deliveryId)
        applied.notes.push(pressedFirst.note)
      }
      const queued = queuedBefore(await store.read(), typed.text, message)
      if (queued) applied.notes.push(queued)
    }
    let next = tracker
    await agyStore
      .sessionStore(dir, root, now, async () => undefined)
      .update(s => {
        const r = turnEvents(tracker, e, {
          isTurnRunning: s.presence.isTurnRunning,
          isStartedByAgy,
          runsCommand: isDesktop,
        })
        next = r.tracker
        isCommand = e.kind === 'PreInvocation' && e.invocationNum === 0 && r.tracker.running?.isCommand === true
        const events = r.events.filter((event): event is Exclude<TurnEvent, { kind: 'left' }> => event.kind !== 'left')
        let x = withParent(isStart ? unreported(s) : s, parent)
        for (const event of events) {
          const isDesktopStart = isDesktop && (event.kind === 'turn-start' || event.kind === 'command-start')
          const at = isDesktopStart ? (deps.processStartedAt ?? now()) : now()
          const one = applyTurnEvent(x, event, { now: at, ...options })
          x = one.state
          applied.notes.push(...one.notes)
          if (one.sentBy?.deliveryId) applied.arrivals.push(one.sentBy.deliveryId)
          if (one.update === 'exchange' || (one.update === 'status-refresh' && applied.update === 'none'))
            applied.update = one.update
        }
        x = withWorkIn(x, pushed)
        if (git !== null && folder !== null) x = placed(x, folder, git)
        if (delegates) x = statusChanged(x, o => delegatesSettled(o, delegates, now()))
        if (activation.agyPath !== null && x.agyPath !== activation.agyPath) x = { ...x, agyPath: activation.agyPath }
        const turnProcess = x.presence.isTurnRunning ? activation.process : undefined
        if (isRootHook && x.turnProcess !== turnProcess) x = { ...x, turnProcess, turnMachine: THIS_MACHINE }
        // The agy CLI records no stop, so a turn of its own can never be told from one the person stopped.
        if (isDesktop && isRootHook && !x.isCommandTurn) x = turnSeen(x, null, now())
        if (isCommand && stepsBeforeTurn !== null) x = { ...x, turnStartStep: stepsBeforeTurn }
        // Claimed before the publish below, so the open at the first ask never runs in the command's hook too.
        if (!isDesktop && isCommand && !x.herdrPanelOpened) {
          x = { ...x, herdrPanelOpened: true }
          isClaimedByCommand = true
        }

        return x
      })
    await atomicWritePrivateFile(trackerPath, JSON.stringify(next))
  })
  await publish(root, deps)
  for (const { id, before } of left) {
    await deps.removeSummary?.(id).catch(() => undefined)
    await saveRefusedCommands(lockedCommandStore(dir, id, now), before, unreadIds(before), LEFT_REASON)
  }
  const commands = lockedCommandStore(dir, root, now, () => publish(root, deps))
  for (const id of applied.arrivals) await markArrived(commands, id)
  if (applied.update === 'exchange') deps.startUpdate(root)
  if (applied.update === 'status-refresh') deps.startUpdate(root, STATUS_REFRESH)

  if (isCommand && !isDesktop) {
    const opened = await deps.openPanel?.()
    if (isClaimedByCommand && opened?.mayBeShown !== true)
      await agyStore
        .sessionStore(dir, root, now, async () => undefined)
        .update(x => ({ ...x, herdrPanelOpened: false }))
    return commandAnswer(applied.notes, opened)
  }

  return NOTE_HOOKS.includes(e.kind) ? injectedSteps(applied.notes) : {}
}

/** Publishes the session's newest state, which a later hook may have saved since this one. */
async function publish(id: string, deps: HookDeps): Promise<void> {
  if (deps.onWrite) await deps.onWrite(await agyStore.readState(deps.dir, id))
}
