import { delegateOf } from '../../core/remote/hc-terminals'
import { RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { remoteViewerReceipts } from '../../core/runtime/remote-viewers'
import { commandsOf, remoteReceipts } from '../../core/runtime/remote-command-state'
import { ompCommandStore } from './command-log'
import { nodePublishFiles } from '../../node-host/atomic-write'
import { summaryFiles } from '../../node-host/summary-files'
import { sessionPreviews, withPreviewPages } from '../../core/runtime/preview-pages'
import { removeSessionSummary, sweepLocalState, writeSessionSummary } from '../../core/remote/session-summary'
import { isNotTakingPresses } from '../../core/remote/press-reads'

import { flattenConversation } from '../../core/domain/conversation'
import { isCompareInBackground } from '../../core/domain/press-messages'
import { screenText } from '../../core/domain/inbox-text'
import type { ScreenTab } from '../../core/domain/inbox-text'
import { ghFinder, ghIn } from '../../core/domain/gh'
import { CLEARED_TOKENS, delegatesInHerdr, herdrCheckGate, herdrTokens } from '../../core/remote/herdr'
import { delegateReadOf } from '../../core/remote/delegate-routing'
import { sessionsBelowReads } from '../../core/remote/asks-below'
import { localStateFolder } from '../../core/remote/local-provider'
import type { Run } from '../../core/domain/gh'
import { publishedSession, unpublishSession } from '../../core/remote/herdr-app'
import type { HerdrFileHost } from '../../core/remote/herdr-app'
import { tellAway } from '../../core/runtime/away-calls'
import { publishedDialog } from '../../core/remote/herdr-envelope'
import { endTurn, turnEnded, withWorkLeft } from '../../core/runtime/session-turns'
import { forkedFrom, hasLedger, isUnseen, needsCatchUp, statusChanged } from '../../core/runtime/session-status'
import { sessionView } from '../../core/view/session-view'
import { delegatesSettled } from '../../core/domain/children'
import {
  askOverConversation,
  NO_CONVERSATION_SCROLL,
  reconcileUpdateStatus,
  runUpdates,
} from '../../core/runtime/session-host'
import type { SessionHost, UpdateHost } from '../../core/runtime/session-host'
import { fetchPrs } from '../../core/runtime/host-prs'
import { wakeAfterSettle } from '../../core/runtime/host-press'
import { nodeStatusRecords } from '../../node-host/status-record-files'
import { screenTabOf } from '../../core/view/tabs'
import { version } from '../package.json'
import { copyFileText } from '../../core/domain/file-text'
import { openTarget } from '../../core/domain/open-targets'
import { exclusiveRun, pruneSessions, readState, statusCallsInOrder, updateState, viewerLeases } from './state'
import type { OmpState } from './state'
import type { TurnEnd } from '../../types'
import { OMP } from './texts'
import { sessionIdOf, sessionOwner } from './host-context'
import type { HostContext, OmpContext } from './host-context'
import { conversationOf } from './omp-messages'

/** Added to the settle window so the timer fires after the window has fully passed. */
const WAKE_MARGIN_MS = 250

/** The session id in a session file's name, `<timestamp>_<sessionId>.jsonl`. Null for any other name. */
function sessionIdInFile(file: string): string | null {
  return /(?:^|[\\/])[^_\\/]+_([^\\/]+)\.jsonl$/.exec(file)?.[1] ?? null
}

export function ompDelegateReader(
  deps: Pick<HostContext['deps'], 'herdrTarget' | 'stateFolder'>,
  logHerdr: (text: string) => void,
  run: Run,
) {
  return delegateReadOf({
    env: process.env,
    herdrTarget: deps.herdrTarget,
    run,
    stateFolder: deps.stateFolder ?? localStateFolder(process.env),
    localFiles: summaryFiles(logHerdr),
  })
}

export function sessionCalls(context: HostContext) {
  const { deps, dir, openPanels, prepared, prFetches, listeners, reportToHerdr, run, memory, sendToAgent, askFor } =
    context
  let swept = false
  const sessionsBelow = sessionsBelowReads(
    deps.herdrTarget,
    run,
    summaryFiles(context.logHerdr),
    deps.stateFolder ?? null,
  )

  function panelScreenTab(id: string): ScreenTab | null {
    const tab = openPanels.get(id)

    return tab === undefined ? null : screenTabOf(tab)
  }

  /** Queues the running turn's exchange with its reply, and marks the turn ended at `at`. */
  function endedTurn(
    id: string,
    s: OmpState,
    reply: string,
    at: number,
    {
      hostTasks,
      how,
      queuesEmptyReply = false,
      isWorkLeft = false,
    }: {
      hostTasks: OmpState['hostTasks']
      how: TurnEnd['how']
      queuesEmptyReply?: boolean
      isWorkLeft?: boolean | undefined
    },
  ): OmpState {
    const ended = endTurn(OMP, { ...s, hostTasks }, reply, openPanels.has(id), at, {
      tab: panelScreenTab(id),
      queuesEmptyReply,
    })

    return withWorkLeft(turnEnded(ended, at, undefined, how), isWorkLeft)
  }

  /** Changes a session's saved state, then tells whoever draws it and the Herdr pane. */
  const notifyChanged = (id: string) => {
    listeners.get(id)?.forEach(listener => listener())
    reportCounts(id)
  }

  const change = async (id: string, fn: Parameters<typeof updateState>[2]) => {
    let isChanged = false
    const saved = await updateState(
      dir,
      id,
      async current => {
        const changed = await fn(current)
        isChanged = changed !== current

        return changed
      },
      deps.now,
    )
    if (isChanged) notifyChanged(id)

    return saved
  }

  const gh = ghFinder(run)
  const glab = ghFinder(run, 'glab')

  /**
   * Reports the session omp shows to the Herdr pane or app terminal it runs in. In an app terminal, each report's turn
   * first publishes the session for the Herdr look, so the files land in the order of the changes. The labels name the
   * session only once its file is written. `left` is a session omp no longer shows, whose file that turn removes first.
   */
  function reportCounts(id: string, left?: string): void {
    if (id !== memory.shownId) return
    deps.background(reportSummary(id, left))
    const target = deps.herdrTarget
    if (!target) return
    const appHome = target.kind === 'terminal' ? target.appHome : null
    deps.background(
      reportToHerdr(
        run,
        async () => {
          if (appHome && left) await unpublishSession(nodePublishFiles, appHome, left).catch(() => undefined)
          const s = await readState(dir, id)
          const commands = await commandsOf(ompCommandStore(dir, id, deps.now), s)
          const now = deps.now()
          const openDialog = context.openDialogs.get(id)?.[0]
          const isPublished =
            target.kind === 'terminal' &&
            (await publishedSession(
              nodePublishFiles,
              appHome,
              {
                receipts: remoteReceipts(commands),
                viewers: remoteViewerReceipts(viewerLeases.peek(id)),
                remoteProtocol: 2,
                remoteActions: RESUMING_REMOTE_ACTIONS,
                remoteHistoryAfter: commands.floor,
                host: 'omp',
                agent: OMP.agent,
                sessionId: id,
                terminal: target.terminal,
                writtenAt: now,
                projectFolder: memory.shownCwd?.(),
                isFetchingPrs: prFetches.isFetching(id),
                isNotTakingPresses: isNotTakingPresses(context.presses.herdrReadAt(), now),
                ...publishedDialog(openDialog),
                version,
                isNextBuild: deps.isNextBuild,
              },
              s,
              context.logHerdr,
            ))
          const view = sessionView(s, now, deps.settleWindowMs)

          return {
            target,
            tokens: herdrTokens(s.ledger, s.stop, view, openDialog ? [openDialog] : []),
            session: isPublished ? id : null,
          }
        },
        deps.after,
      ),
    )
  }

  /**
   * The summary writes and removals, one after another, so a removal is never overtaken by a write before it. A
   * failure is logged, and the ones after it still run.
   */
  let summaryWork: Promise<void> = Promise.resolve()
  const inSummaryOrder = (work: () => Promise<void>) =>
    (summaryWork = summaryWork
      .then(work)
      .catch((error: unknown) =>
        context.logHerdr(
          `inbox: the session summary could not be updated: ${error instanceof Error ? error.message : error}`,
        ),
      ))

  /** Writes the summary of the session omp shows, which a scoped inbox lists, after removing that of `left`. */
  const reportSummary = (id: string, left?: string) =>
    inSummaryOrder(async () => {
      const folder = deps.stateFolder
      if (!folder) return
      const files = summaryFiles(context.logHerdr)
      if (left) await removeSessionSummary(files, folder, 'omp', left, process.pid)
      const s = await readState(dir, id)
      const now = deps.now()
      const dialog = context.openDialogs.get(id)?.[0]
      const source = {
        client: 'omp' as const,
        sessionId: id,
        agent: OMP.agent,
        projectFolder: memory.shownCwd?.() ?? null,
        remoteActions: RESUMING_REMOTE_ACTIONS,
        openDialog: dialog ?? null,
        env: process.env,
      }
      const view = sessionView(s, now, deps.settleWindowMs)
      const isClaimed = await writeSessionSummary(
        files,
        folder,
        source,
        s,
        view,
        now,
        process.pid,
        context.pressOutcomes.of(id),
      )
      if (isClaimed) context.presses.wake()
    })

  /** Writes the summary of session `id` while omp shows it, and resolves once it is written. */
  const writeSummary = (id: string) => (id === memory.shownId ? reportSummary(id) : Promise.resolve())

  /** Removes the session's summary and published file, and clears every token and label, as omp shuts down. */
  async function reportEnded(id: string): Promise<boolean> {
    const folder = deps.stateFolder
    const removal = folder
      ? inSummaryOrder(() => removeSessionSummary(summaryFiles(context.logHerdr), folder, 'omp', id, process.pid))
      : Promise.resolve()
    const target = deps.herdrTarget
    if (!target) {
      await removal
      return false
    }
    const appHome = target.kind === 'terminal' ? target.appHome : null
    const [, isTaken] = await Promise.all([
      removal,
      reportToHerdr(
        run,
        async () => {
          if (appHome) await unpublishSession(nodePublishFiles, appHome, id).catch(() => undefined)

          return { target, tokens: CLEARED_TOKENS, session: null }
        },
        deps.after,
      ),
    ])

    return isTaken
  }

  function hostFor(ctx: OmpContext): SessionHost<OmpState> & Pick<HerdrFileHost<OmpState>, 'viewers' | 'tellAway'> {
    const { id, isCurrent } = sessionOwner(ctx, memory)
    const cwd = ctx.cwd

    return {
      now: deps.now,
      viewers: viewerLeases.of(id, () => reportCounts(id)),
      commands: ompCommandStore(dir, id, deps.now, () => reportCounts(id)),
      read: () => readState(dir, id),
      readDurable: () => readState(dir, id),
      update: fn => change(id, fn),
      exclusive: fn => exclusiveRun(dir, id, fn),
      ask: askFor(ctx, id),
      deliver: async (_s, text) => {
        if (!isCurrent()) return { state: 'rejected', reason: 'the conversation changed first' }
        const why = await sendToAgent(ctx, text)

        return why === null ? { state: 'accepted', queuedId: null } : { state: 'rejected', reason: why }
      },
      perform: async (_s, effect) =>
        effect.kind === 'scroll'
          ? NO_CONVERSATION_SCROLL
          : effect.kind === 'copy'
            ? deps.copy(effect.text)
            : effect.kind === 'copy-file'
              ? copyFileText(run, effect.path, cwd, deps.copy)
              : openTarget(run, effect.target, cwd, deps.home),
      refreshPrsIfDue: async () => fetchPrsWhenDue(ctx, true),
      checkDelegatesIfDue: async () => checkDelegatesWhenDue(ctx),
      tellAway: () => deps.background(tellAwayWhenDue(ctx)),
      refreshPrs: () =>
        prFetches.fetchNow(
          id,
          async () => {
            if (isCurrent()) await fetchPrs(hostFor(ctx), true, true)
          },
          true,
        ),
      fetchPrsInBackground: () => {
        if (isCurrent()) fetchPrsNow(ctx)
      },
      gh: {
        shared: {
          read: async () => memory.prShared,
          write: async change => {
            memory.prShared = change(memory.prShared)
          },
        },
        find: gh.find,
        forget: gh.forget,
        run: (_s, bin, onUnstartable) => ghIn(run, bin, cwd, onUnstartable),
        noteMissing: isMissing => {
          memory.isGhMissing = isMissing
        },
      },
      glab: { find: glab.find, forget: glab.forget },
      settleWindowMs: deps.settleWindowMs,
      newId: deps.newId,
      comparePage: deps.comparePage,
      compareInBackground: isCompareInBackground('omp'),
      supportsResume: true,
    }
  }

  /** The session branch's conversation as the inbox model reads it. Empty when there is none or it cannot be read. */
  const conversationText = (ctx: OmpContext): string => {
    try {
      return flattenConversation(conversationOf(ctx.sessionManager.getBranch()))
    } catch {
      return ''
    }
  }

  /** The host for an update, which catches up over the branch's conversation when the ledger may have missed turns. */
  function updateHostFor(ctx: OmpContext, unseenBranch?: string): UpdateHost<OmpState> {
    const host = hostFor(ctx)
    const { id, isCurrent } = sessionOwner(ctx, memory)

    return {
      ...host,
      names: OMP,
      inOrder: fn => statusCallsInOrder(dir, id, fn),
      delegate: () => context.delegate(id).then(delegateOf),
      sessionsBelow,
      background: results => deps.background(results),
      ...(deps.isNextBuild ? { records: nodeStatusRecords('omp', dir, id) } : {}),
      ...withSessionPreviews(id),
      catchUp: (s, canAsk) => {
        const initial = s.presence.turnsStarted === 0 ? unseenBranch : undefined
        if (initial === undefined && !isCurrent()) return Promise.resolve({ kind: 'deferred' as const })
        const conversation = initial ?? conversationText(ctx)
        return askOverConversation(
          host,
          OMP,
          s,
          screenText(OMP, openPanels.has(id), panelScreenTab(id)),
          conversation,
          canAsk,
        )
      },
    }
  }

  const tellAwayWhenDue = (ctx: OmpContext): Promise<void> => tellAway(updateHostFor(ctx))

  /**
   * A session that holds turns the inbox never saw, as when it is resumed or forked, or the extension was turned on
   * in it, is marked `behind`, and its first update catches up over the branch.
   */
  async function catchUpOnStart(ctx: OmpContext): Promise<void> {
    const { id, isCurrent } = sessionOwner(ctx, memory)
    let branch: string | undefined
    const saved = await change(id, s => {
      if (!isUnseen(s) || !isCurrent()) return s
      branch = conversationText(ctx)
      if (!branch) return s

      return { ...s, presence: { ...s.presence, ledgerState: 'behind' } }
    })
    const hasPendingCatchUp = saved.pending.length > 0 && needsCatchUp(saved)
    if (!isCurrent() || !(branch || hasPendingCatchUp)) return
    await runUpdates({
      ...updateHostFor(ctx, branch),
      exclusive: fn => exclusiveRun(dir, id, fn, 'wait'),
    })
  }

  /**
   * A forked session continues its parent's ledger, as the mod's fork does, when the parent saved one. The Status, items,
   * the task list and closed records carry over, so the fork's catch-up does not offer back what the person already closed.
   * A parent with no saved ledger leaves the fork to catch up over its branch.
   */
  async function continueFork(ctx: OmpContext, parentFile: string | undefined): Promise<void> {
    const { id, isCurrent } = sessionOwner(ctx, memory)
    const parentId = parentFile === undefined ? null : sessionIdInFile(parentFile)
    if (parentId === null || parentId === id) return
    const parent = await readState(dir, parentId).catch(() => null)
    if (parent === null || !hasLedger(parent)) return
    await change(id, s => (isCurrent() ? forkedFrom(s, parent) : s))
  }

  /** Runs once for each session in this process: clears an update flag a crashed process left, and prunes old sessions. */
  function prepare(ctx: OmpContext): void {
    const id = sessionIdOf(ctx)
    if (prepared.has(id)) return
    prepared.add(id)
    if (!swept && deps.stateFolder) {
      swept = true
      deps.background(sweepLocalState(summaryFiles(context.logHerdr), deps.stateFolder, deps.now()))
    }
    deps.background(reconcileUpdateStatus(hostFor(ctx)))
    deps.background(pruneSessions(dir, id))
  }

  const isHerdrCheckDue = herdrCheckGate()

  function checkDelegatesWhenDue(ctx: OmpContext): void {
    const id = sessionIdOf(ctx)
    if (!isHerdrCheckDue(id, deps.now())) return
    deps.background(
      (async () => {
        const states = await delegatesInHerdr((await readState(dir, id)).ledger.overview, run, deps.herdrTarget)
        if (states) await change(id, s => statusChanged(s, o => delegatesSettled(o, states, deps.now())))
      })(),
    )
  }

  function fetchPrsNow(ctx: OmpContext): void {
    const host = hostFor(ctx)
    deps.background(prFetches.fetchNow(sessionIdOf(ctx), () => fetchPrs(host, true)))
  }

  function fetchPrsWhenDue(ctx: OmpContext, isTabShown: boolean): void {
    const id = sessionIdOf(ctx)
    if (prFetches.isFetching(id)) return
    deps.background(
      (async () => {
        const host = hostFor(ctx)
        const s = await host.read()
        const seen = { ...s, prViews: { ...s.prViews, isGhMissing: memory.isGhMissing } }
        await prFetches.fetchWhenDue(id, seen, isTabShown, () => fetchPrs(host, true))
      })(),
    )
  }

  function wakeLater(ctx: OmpContext, owner = sessionOwner(ctx, memory)): void {
    if (!owner.isCurrent()) return
    const timer = ctx.setTimeout(() => {
      owner.signal.removeEventListener('abort', stop)
      if (owner.isCurrent()) deps.background(wakeAfterSettle(hostFor(ctx)))
    }, deps.settleWindowMs + WAKE_MARGIN_MS)
    const stop = () => ctx.clearTimer?.(timer)
    owner.signal.addEventListener('abort', stop, { once: true })
  }

  const previews = deps.previewPages?.(context.logHerdr)
  const withSessionPreviews = (id: string) => {
    const session = previews && sessionPreviews(previews, id)
    return session ? { previews: session } : {}
  }

  /** `change` for an agent tool call, which also writes the session's previews pages. */
  async function changeByTool(id: string, fn: (s: OmpState) => OmpState) {
    const place = previews?.placeOf(id) ?? null
    const saved = await change(id, s => withPreviewPages(fn(s), place))
    if (place) await previews?.write(place, saved.ledger)
  }

  return {
    change,
    changeByTool,
    previewPages: previews,
    notifyChanged,
    endedTurn,
    hostFor,
    updateHostFor,
    tellAwayWhenDue,
    reportCounts,
    writeSummary,
    reportEnded,
    prepare,
    continueFork,
    catchUpOnStart,
    fetchPrsNow,
    fetchPrsWhenDue,
    checkDelegatesWhenDue,
    wakeLater,
  }
}

export type SessionCalls = ReturnType<typeof sessionCalls>
