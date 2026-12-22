import { existsSync } from 'node:fs'
import { join } from 'node:path'

import type { Run } from '../core/domain/gh'
import { herdrReporter, herdrReportKey, herdrTarget, herdrTokens } from '../core/remote/herdr'
import { publishedSession, unpublishSession } from '../core/remote/herdr-app'
import type { EnvelopeSource } from '../core/remote/herdr-envelope'
import { isNotTakingPresses } from '../core/remote/press-reads'
import { commandsOf, remoteReceipts } from '../core/runtime/remote-command-state'
import type { CommandStore } from '../core/runtime/remote-command-state'
import { remoteViewerReceipts, viewedTab } from '../core/runtime/remote-viewers'
import { NEXT_BUILD_MARK } from '../core/view/banners'
import { isWaitingRow } from '../core/view/rows'
import type { RowView } from '../core/view/rows'
import { sessionView } from '../core/view/session-view'
import type { Dialog, Session } from '../types'
import { nodePublishFiles } from './atomic-write'
import { herdrLog } from './herdr-log'
import { openPanelIn } from './herdr-panel'
import { mayReport, readClaim } from './herdr-terminal'
import { withLock } from './lock'
import { isPidRunning } from './pid'
import { savedPressReadAt } from './press-reads-file'
import { statePath } from './session-state'
import { readViewers } from './viewer-files'

/** A session as a Node host saves it, with when it ended and the newest report Herdr took. */
type ReportedSession = Session & {
  sessionId: string
  endedAt: number | null
  writtenAt?: number
  herdrReport?: { key: string; seq: number }
  /**
   * Whether the session reached its first question or task that waits on the person, or opened the inbox panel beside
   * its Herdr app terminal at the person's command, so the panel opens on its own at most once per session. A start or
   * resume clears it.
   */
  herdrPanelOpened?: boolean
  /** When the session's last open at the first ask failed. Only a question or task that came after it tries again. */
  herdrPanelFailedAt?: number
}

/** What a Node host gives the publisher about one of its sessions. */
type PublishingHost<S extends ReportedSession> = {
  read(sessionId: string): Promise<S>
  save(sessionId: string, change: (s: S) => S): Promise<unknown>
  commands(sessionId: string): CommandStore
  /** The envelope fields the host sets itself: its id and agent, actions, folder and dialog. */
  source(
    s: S,
  ): Omit<
    EnvelopeSource,
    | 'receipts'
    | 'viewers'
    | 'remoteProtocol'
    | 'remoteHistoryAfter'
    | 'sessionId'
    | 'terminal'
    | 'writtenAt'
    | 'isNotTakingPresses'
    | 'isNextBuild'
  >
  /** The agent's dialogs that wait on the person, which the Herdr sidebar line names. */
  dialogs(s: S): readonly Dialog[]
  settleWindowMs: number
  /** The plugin's folder, which holds `NEXT_BUILD_MARK` on a next build. */
  pluginRoot: string
  /**
   * Whether the host opens the inbox panel beside its app terminal at the session's first question or task that waits on
   * the person. A host that shows no count of its own, such as agy or the Codex CLI, does, since nothing else shows what
   * waits until the panel opens.
   */
  opensPanelAtFirstAsk?: boolean
}

/**
 * Reports each written state to the Herdr app terminal or pane in `env`, or is undefined when `env` names neither.
 * A host whose hooks, updates and server run in separate processes reports from each, so each report runs under the
 * session's Herdr lock and reads the newest saved state, never the state its own write left. Reports then go out in the
 * order they run, which `hc label` needs since it takes no `seq`. In an app terminal the report first publishes the
 * session for the Herdr look, and only while the session's claim on the terminal lets it report. A session whose saved
 * state has ended reports nothing, since a later session's end frees the terminal's claim for any session. The session
 * keeps the newest report Herdr took, and a report that would match it sends none. A report that fails to send is not
 * kept, so the next write sends it again. For a host that `opensPanelAtFirstAsk`, the first published state with a
 * question or task that waits on the person opens the panel, unless a look shows the session already. The session saves
 * that first ask under the lock, whether or not a look shows it, and opens after the lock, so each session opens the
 * panel on its own at most once, and a panel the person closed stays closed. An open that fails clears what it saved,
 * and saves when it failed, so a question or task that comes after it tries again.
 */
export function herdrPublisher<S extends ReportedSession>(
  env: NodeJS.ProcessEnv,
  run: Run,
  dir: string,
  now: () => number,
  host: PublishingHost<S>,
  log = herdrLog(dir),
): ((written: S) => Promise<void>) | undefined {
  const target = herdrTarget(env)
  if (!target) return undefined
  const report = herdrReporter(log)
  const isNextBuild = existsSync(join(host.pluginRoot, NEXT_BUILD_MARK))

  return async written => {
    const id = written.sessionId
    let isPanelDue = false
    await withLock(`${statePath(dir, id)}.herdr`, async () => {
      const isReported = async () =>
        target.kind === 'pane' || mayReport(await readClaim(dir, target.terminal), id, isPidRunning)
      if (!(await isReported())) return
      const [s, viewers, pressesReadAt] = await Promise.all([
        host.read(id),
        readViewers(dir, id),
        target.kind === 'terminal' ? savedPressReadAt(dir, target.terminal) : undefined,
      ])
      if (s.endedAt !== null) return
      const commands = await commandsOf(host.commands(id), s)
      const at = now()
      const seq = s.writtenAt ?? at
      const appHome = target.kind === 'terminal' ? target.appHome : null
      const isPublished =
        appHome !== null &&
        (await publishedSession(
          nodePublishFiles,
          appHome,
          {
            ...host.source(s),
            receipts: remoteReceipts(commands),
            viewers: remoteViewerReceipts(viewers.leases),
            remoteProtocol: 2,
            remoteHistoryAfter: commands.floor,
            sessionId: id,
            terminal: target.kind === 'terminal' ? target.terminal : '',
            writtenAt: Math.max(seq, viewers.writtenAt, commands.writtenAt),
            isNotTakingPresses: isNotTakingPresses(pressesReadAt, at),
            isNextBuild,
          },
          s,
          log,
        ))
      if (isPublished && appHome && !(await isReported())) {
        await unpublishSession(nodePublishFiles, appHome, id)
        return
      }
      const view = sessionView(s, at, host.settleWindowMs)
      const failedAt = s.herdrPanelFailedAt ?? null
      const isAskToOpenAt = (row: RowView) => isWaitingRow(row) && (failedAt === null || (row.at ?? 0) > failedAt)
      const hasWaitingAsk = [...view.needsYou.questions, ...view.needsYou.tasks].some(isAskToOpenAt)
      const isShown = viewedTab(viewers.leases, at) !== null
      const isFirstAsk = host.opensPanelAtFirstAsk === true && isPublished && !s.herdrPanelOpened && hasWaitingAsk
      if (isFirstAsk) await host.save(id, saved => ({ ...saved, herdrPanelOpened: true }))
      isPanelDue = isFirstAsk && !isShown
      const tokens = herdrTokens(s.ledger, s.stop, view, host.dialogs(s))
      const r = { target, tokens, session: isPublished ? id : null, seq }
      const key = herdrReportKey(r)
      if (key === s.herdrReport?.key) return
      if (!(await report(run, async () => r))) return
      await host.save(id, saved => ({ ...saved, herdrReport: { key, seq } }))
    }).catch(() => undefined)
    if (!isPanelDue) return
    const opened = await openPanelIn(run, target, '', false)
    log(`opened at the first ask: ${opened.text}`)
    if (!opened.mayBeShown)
      await withLock(`${statePath(dir, id)}.herdr`, () =>
        host.save(id, s => ({ ...s, herdrPanelOpened: false, herdrPanelFailedAt: now() })),
      ).catch(() => undefined)
  }
}
