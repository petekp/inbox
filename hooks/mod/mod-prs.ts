import {
  fetchPrs as fetchSessionPrs,
  isPrPollDue,
  isStatusLeftOpen,
  type ShownElsewhere,
} from '../../core/runtime/host-prs'
import { isPrsTabShown, tabOnScreen } from './mod-drawn'
import type { Mod } from './mod-ports'
import { isPrFetchBusy, queuePrFetch } from './mod-pr-queue'
import { commitLedger } from './mod-session-write'
import { currentOwner, isCurrent } from './mod-sessions'
import { mod } from './mod-state'
import type { FetchAsk } from '../../core/domain/pr-fetch'
import { withMadePrs } from '../../core/runtime/session-turns'

type PrCalls = Pick<
  Mod,
  | 'atoms'
  | 'clock'
  | 'pane'
  | 'saves'
  | 'history'
  | 'commit'
  | 'sendUi'
  | 'publishStatus'
  | 'syncLook'
  | 'hostOf'
  | 'fetchPrs'
>

/**
 * Call it before the tab draws: it marks the fetch first, so the tab opens on
 * "Checking for PRs…" and not on "No PRs".
 */
export async function findPrs(m: PrCalls) {
  if (await m.atoms.demo.read()) return
  await markFetching(m, true)
  void m.fetchPrs(true)
}

export async function linkPrs(m: PrCalls, refs: string[]) {
  if (refs.length === 0) return
  const owner = currentOwner()
  const { ledger } = await m.atoms.session.read()
  if (refs.every(r => ledger.prs.includes(r) && ledger.madePrs?.includes(r))) return
  if (!isCurrent(owner)) return
  await commitLedger(m, l => withMadePrs(l, refs), owner)
  const shown = await isPrsTabShown(m)
  if (isCurrent(owner)) void m.fetchPrs(shown)
}

/** Marks whether a PR fetch runs, which the PRs tab shows. */
function markFetching(m: PrCalls, isFetching: boolean) {
  return m.commit(currentOwner(), s =>
    s.prViews.isFetching === isFetching ? s : { ...s, prViews: { ...s.prViews, isFetching } },
  )
}

export function fetchPrs(m: PrCalls, findsBranchPr: boolean, isPress = false): Promise<void> {
  return queuePrFetch(findsBranchPr, isPress, ask => fetchPrsNow(m, ask))
}

async function fetchPrsNow(m: PrCalls, ask: FetchAsk) {
  const owner = currentOwner()
  try {
    await markFetching(m, true)
    await fetchSessionPrs(m.hostOf(owner), ask.findsBranchPr, ask.isPress)
  } finally {
    mod.prFetchEndedAt = await m.clock.now()
    // Fetches run one at a time across conversations, so the drawn session reads whether one still runs.
    await markFetching(m, mod.nextFetch !== null)
  }
  void m.sendUi(['read']).catch(() => undefined)
}

/**
 * Reads the PRs when they are due. `shownElsewhere` is what another look shows, which counts as the person being around. A
 * Status this pane was left open on counts as the person being away.
 */
export async function pollPrs(m: PrCalls, shownElsewhere: ShownElsewhere | null = null) {
  const [away, session, ownTab, now] = await Promise.all([
    m.atoms.away.read(),
    m.atoms.session.read(),
    tabOnScreen(m),
    m.clock.now(),
  ])
  const isLeftOpen = isStatusLeftOpen(session, ownTab, now)
  const poll = {
    lastFetchedAt: mod.prFetchEndedAt,
    now,
    tab: ownTab === 'prs' ? ownTab : (shownElsewhere ?? (isLeftOpen ? null : ownTab)),
    isAway: shownElsewhere === null && (away.isAway || isLeftOpen),
  }
  const isFetching = isPrFetchBusy()
  if (isPrPollDue({ ...session, prViews: { ...session.prViews, isFetching } }, poll))
    await m.fetchPrs(poll.tab === 'prs')
}
