import { choicesInView } from '../../core/view/choice-lines'
import type { UiEvent } from '../../core/view/ui-controller-types'
import type { LookContext } from './look-presses'
import type { ListScroll } from './paint-list'
import type { HomeKey } from './session-homes'
import { HERDR_CHECK_MS, HERDR_FORMAT } from '../../core/remote/herdr'
import type { ListInput } from '../../core/view/timing'
import { newPressId } from './press-file'
import { StatusLook, isSameHost, writeLook, writeReport, type Host } from './status-look'
import type { HeldRead } from './reads'

/**
 * How often the look tells the host each tab it reports is still shown. The host reads PRs at most every two minutes.
 * It asks Herdr about delegates at most every `HERDR_CHECK_MS`, timed by its own clock when it reads a report, so the
 * Status reports twice as often and the host's limit alone sets the pace.
 */
const SHOWN_REPORT_MS: Record<ReportedTab, number> = { prs: 30_000, overview: HERDR_CHECK_MS / 2 }

/** The tabs whose showing the host acts on: the PRs tab, whose PRs it reads, and the Status, whose delegates it follows. */
type ReportedTab = 'prs' | 'overview'

type ShownTarget = { host: Host; tab: ReportedTab }

/** What a report reads of the session page the look shows. */
type ReportedPage = {
  ui: Parameters<typeof choicesInView>[0] & { listInput?: ListInput | null }
  apply(events: UiEvent[], cx: LookContext): void
  entry: Pick<Host, 'sessionId' | 'place'> | null
  read: HeldRead | null
  homeKey: HomeKey | null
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

/** What the panel tells a session's host about its use: the looks at the Status, and that its PRs tab or Status is shown. */
export class LookReports {
  status = new StatusLook()
  private shown = new ShownReport()

  /**
   * Writes what is due at this check, each report to the session it is about. `isPaneOnScreen` is whether the Herdr app
   * shows the pane, `pages` what the pane shows, and `scroll` how far its Status list is scrolled. Before that, the page's controller hears which
   * choices are in view, unless the pane is closing, when `cx` is null.
   */
  async check(
    isPaneOnScreen: boolean,
    { isInboxShown, page }: { isInboxShown: boolean; page: ReportedPage },
    now: number,
    cx: LookContext | null,
    scroll: Pick<ListScroll, 'statusY'> | null,
  ): Promise<void> {
    const isPaneShown = isPaneOnScreen && isInboxShown
    const scrollY = scroll?.statusY(page.homeKey)
    const inView = this.status.choicesInView(isPaneShown, now, scrollY)
    const events = inView === null ? [] : choicesInView(page.ui, inView)
    if (cx !== null && events.length > 0) page.apply(events, cx)
    const ended = this.status.check(isPaneShown, now, scrollY, page.ui.listInput)
    const target = this.shown.check(shownTarget(isPaneShown, page), now)
    if (ended) await writeLook(ended)
    if (target) await writeShown(target, now)
  }
}
