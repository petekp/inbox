import { isBlankLedger } from '../../core/domain/ledger'
import { isCompareInBackground } from '../../core/domain/press-messages'
import type { RowPress } from '../../core/domain/presses'
import { demoAfterPress, demoReplied, demoSent } from '../../core/runtime/press-effects'
import { pressOn } from '../../core/runtime/session-presses'
import { withCollapse } from '../../core/view/collapse'
import { demoSession } from '../../core/view/demo'
import { withDialogRow } from '../../core/view/dialog-row'
import type { HeardState, McpPressReply, McpTabView, PendingMessage } from '../../core/view/mcp-tab'
import type { PrPress } from '../../core/view/pr-press'
import { sessionView } from '../../core/view/session-view'
import { NO_SYNC_INPUTS } from '../../core/view/sync-state'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { Holds } from '../../core/view/timing'
import { pageName } from '../../node-host/mcp-tab'
import { emptyAgyState } from './state'
import type { AgyState } from './state'
import { ANTIGRAVITY } from './texts'

/** The desktop tab polls every 3s, so keep Undo open for two polls past `SETTLED_MS`, matching Codex. */
const POLL_MS = 3_000
export const DESKTOP_SETTLE_WINDOW_MS = SETTLED_MS + 2 * POLL_MS

/** What the view says about the server that built it. */
export type ServerAbout = Pick<
  McpTabView,
  'serverBuild' | 'isNextBuild' | 'serverLoadError' | 'isPluginFolderGone' | 'isRestartNeeded'
>

type DesktopMeta = {
  about: ServerAbout
  isFetchingPrs: boolean
  isGhMissing: boolean
  devPage: string
  pendingMessages?: PendingMessage[]
}

function heardOf(s: AgyState): HeardState {
  const hasAny = s.presence.turnsStarted > 0 || s.root !== null || s.transcriptPath !== null || !isBlankLedger(s.ledger)

  return hasAny ? 'heard' : 'none'
}

export function buildDesktopView(
  s: AgyState,
  id: string,
  now: number,
  holds: Holds = NO_HOLDS,
  isDemo = false,
  meta: DesktopMeta,
): McpTabView<AgyState> {
  const session: AgyState = { ...s, prViews: { ...s.prViews, isGhMissing: !isDemo && meta.isGhMissing } }
  const inputs = {
    ...NO_SYNC_INPUTS,
    isFetchingPrs: !isDemo && meta.isFetchingPrs,
    openDialog: s.openDialog?.kind ?? null,
    isDemo,
  }
  const built = sessionView(session, now, DESKTOP_SETTLE_WINDOW_MS, holds, {}, false, inputs)
  const view = withDialogRow(built, s.openDialog, ANTIGRAVITY.agent)

  return {
    ...view,
    heard: isDemo ? 'heard' : heardOf(s),
    at: now,
    source: { session, holds, inputs },
    thread: id,
    devPage: meta.devPage,
    ...meta.about,
    isFetchingPrs: !isDemo && meta.isFetchingPrs,
    isGhMissing: !isDemo && meta.isGhMissing,
    supportsResume: true,
    pendingMessages: meta.pendingMessages ?? [],
  }
}

export function blankDesktopView(now: number, devPage: string, about: ServerAbout): McpTabView<AgyState> {
  return buildDesktopView(emptyAgyState(''), '', now, NO_HOLDS, false, {
    about,
    isFetchingPrs: false,
    isGhMissing: false,
    devPage,
    pendingMessages: [],
  })
}

export function makeDesktopDemo({
  now,
  comparePage,
  currentPage,
  about,
}: {
  now: () => number
  comparePage: string
  currentPage: () => Promise<string>
  about: () => ServerAbout
}) {
  const demos = new Map<string, AgyState>()

  const demoOf = (id: string): AgyState => {
    const known = demos.get(id)
    if (known) return known
    const created: AgyState = { ...emptyAgyState(id), ...demoSession(now(), ANTIGRAVITY.agent) }
    demos.set(id, created)

    return created
  }

  const serveDemo = async (id: string, state: AgyState, holds: Holds): Promise<McpTabView<AgyState>> =>
    buildDesktopView(state, id, now(), holds, true, {
      about: about(),
      isFetchingPrs: false,
      isGhMissing: false,
      devPage: pageName(await currentPage()),
      pendingMessages: [],
    })

  async function onDemoPress(
    id: string,
    p: RowPress | PrPress,
    thread: unknown,
    holds: Holds,
    pressedAt?: number,
  ): Promise<McpPressReply<AgyState>> {
    const s = demoOf(id)
    const r =
      thread === id
        ? pressOn(
            s,
            p,
            Math.min(pressedAt ?? now(), now()),
            { settleWindowMs: DESKTOP_SETTLE_WINDOW_MS, holds },
            { comparePage, compareInBackground: isCompareInBackground('antigravity') },
          )
        : ({ stale: true } as const)
    if ('stale' in r) return { view: await serveDemo(id, s, holds), copy: null, error: null, note: 'stale' }
    const after = demoAfterPress(
      { lastActions: s.lastActions, turns: s.presence },
      r,
      new Set(Object.keys(holds.replies)),
    )
    const next: AgyState = {
      ...s,
      ledger: after.ledger,
      lastActions: after.lastActions,
      presence: { ...s.presence, ...after.turns },
    }
    demos.set(id, next)
    const sent = demoSent(r, after.turns)
    if (sent)
      setTimeout(() => {
        const d = demos.get(id)
        if (!d) return
        const replied = demoReplied({ lastActions: d.lastActions, turns: d.presence }, sent)
        demos.set(id, { ...d, lastActions: replied.lastActions, presence: { ...d.presence, ...replied.turns } })
      }, SETTLED_MS).unref()

    return { view: await serveDemo(id, next, holds), copy: null, error: null, note: null, pendingMessages: [] }
  }

  async function collapseDemo(
    id: string,
    row: string,
    isCollapsed: boolean,
    holds: Holds,
  ): Promise<McpTabView<AgyState>> {
    const next = withCollapse(demoOf(id), row, isCollapsed, now())
    demos.set(id, next)

    return serveDemo(id, next, holds)
  }

  return { demoOf, serveDemo, onDemoPress, collapseDemo }
}
