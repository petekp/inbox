import { isHiddenPrReadDue, PR_POLL_MS, PRS_HIDDEN_REFRESH_MS } from '../../core/domain/pr-fetch'
import { HERDR_CHECK_MS, HERDR_FORMAT } from '../../core/remote/herdr'
import { newPressId } from './press-file'
import { StatusLook, isSameHost, writeLook, writeReport, type Host } from './status-look'
import type { CachedSession } from './cached-session'
import type { HeldRead } from './reads'

/**
 * How often the look tells the host each tab it reports is still shown. The host reads PRs at most every two minutes.
 * It asks Herdr about delegates at most every `HERDR_CHECK_MS`, timed by its own clock when it reads a report, so the
 * Status reports twice as often and the host's limit alone sets the pace.
 */
const SHOWN_REPORT_MS: Record<ReportedTab, number> = { prs: 30_000, overview: HERDR_CHECK_MS / 2 }

/** The tabs whose showing the host acts on: the PRs tab, whose PRs it reads, and the Status, whose delegates and open PRs it follows. */
type ReportedTab = 'prs' | 'overview'

type ShownTarget = { host: Host; tab: ReportedTab }

/** What a report reads of the session page the look shows. */
type ReportedPage = {
  ui: { tab: string }
  entry: Pick<Host, 'sessionId' | 'place'> | null
  read: HeldRead | null
}

/**
 * The session and tab the look shows, when the host acts on that tab, or null: the pane is not shown, another tab is,
 * or the session's file is not read.
 */
function shownTarget(isPaneShown: boolean, { ui: { tab }, entry, read }: ReportedPage): ShownTarget | null {
  if (!isPaneShown || (tab !== 'prs' && tab !== 'overview') || entry === null || read?.is !== 'read') return null
  const { sessionId, place } = entry

  return { host: { sessionId, place, terminal: read.envelope.terminal }, tab }
}

/** When the look last told a host which tab it shows, so it tells again on opening the tab and each `SHOWN_REPORT_MS` of the tab. */
class ShownReport {
  private last: (ShownTarget & { at: number }) | null = null

  /** The session and tab to report at this check, or null when the host heard lately or no reported tab is shown. */
  check(target: ShownTarget | null, now: number): ShownTarget | null {
    if (target === null) {
      this.last = null
      return null
    }
    const last = this.last
    const isSame = last !== null && isSameHost(last.host, target.host) && last.tab === target.tab
    if (isSame && now - last.at < SHOWN_REPORT_MS[target.tab]) return null
    this.last = { ...target, at: now }

    return target
  }
}

function writeShown({ host, tab }: ShownTarget, now: number): Promise<void> {
  const id = newPressId(now, host.place.io.random())
  const at = { at: now }

  return writeReport(host, { format: HERDR_FORMAT, id, ...(tab === 'prs' ? { prsShown: at } : { statusShown: at }) })
}

/** How many reports in a row a host may leave without a read before it hears them only as often as a hidden session reads. */
const QUICK_REPORTS = 3

/** What a report reads of a session that the one on the page runs. */
type RunEntry = Pick<CachedSession, 'sessionId' | 'place' | 'ended' | 'held'>

/**
 * The reports that a coordinator's Status is shown, each to the host of a session it runs. That Status says that
 * nothing needs the person only while the open PRs of each such session were read lately, and a session nobody looks at
 * may not read its own. A host hears it only once a PR is due, and again each `PR_POLL_MS` until a read is saved.
 * After `QUICK_REPORTS` with no read it hears one each `PRS_HIDDEN_REFRESH_MS`, as with gh signed out there or a PR that
 * GitHub answers with an error. On another machine each report is a remote command.
 */
class RunReports {
  private readonly told = new WeakMap<RunEntry, { at: number; unanswered: number }>()

  /** The hosts to tell at this check. */
  check(runs: readonly RunEntry[], now: number): Host[] {
    return runs.flatMap(entry => {
      const { sessionId, place, ended, held } = entry
      const { read } = held
      if (ended || held.unreachable !== null || read?.is !== 'read' || read.isNotTakingPresses) return []
      if (!isHiddenPrReadDue(read.session, now)) {
        this.told.delete(entry)
        return []
      }
      const { at, unanswered } = this.told.get(entry) ?? { at: -Infinity, unanswered: 0 }
      const waitMs = unanswered < QUICK_REPORTS ? PR_POLL_MS : PRS_HIDDEN_REFRESH_MS
      if (now - at < waitMs) return []
      this.told.set(entry, { at: now, unanswered: unanswered + 1 })

      return [{ sessionId, place, terminal: read.envelope.terminal }]
    })
  }
}

function writeShownOnCoordinator(host: Host, now: number): Promise<void> {
  const id = newPressId(now, host.place.io.random())

  return writeReport(host, { format: HERDR_FORMAT, id, statusShown: { at: now, isOnCoordinatorPage: true } })
}

/**
 * What the panel tells a session's host about its use: the looks at the Status, and that its PRs tab, its Status or its
 * coordinator's Status is shown.
 */
export class LookReports {
  status = new StatusLook()
  private shown = new ShownReport()
  private runs = new RunReports()

  /**
   * Writes what is due at this check, each report to the session it is about. `isPaneShown` is whether the Herdr app
   * shows `page`, `runs` the sessions its session runs, and `scrollY` how far its Status list is scrolled.
   */
  async check(
    isPaneShown: boolean,
    page: ReportedPage,
    runs: readonly RunEntry[],
    now: number,
    scrollY = 0,
  ): Promise<void> {
    const ended = this.status.check(isPaneShown, now, scrollY)
    const target = this.shown.check(shownTarget(isPaneShown, page), now)
    if (ended) await writeLook(ended)
    if (target) await writeShown(target, now)
    const isStatusShown = isPaneShown && page.ui.tab === 'overview'
    if (!isStatusShown) return
    // Another machine may take long to answer, and the next check must not wait for it.
    for (const host of this.runs.check(runs, now)) void writeShownOnCoordinator(host, now).catch(() => undefined)
  }
}
