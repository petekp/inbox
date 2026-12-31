import { fetchPrs as fetchSessionPrs, isPrPollDue } from '../../core/runtime/host-prs'
import { isPrsTabShown } from './mod-drawn'
import type { Mod } from './mod-ports'
import { isPrFetchBusy, queuePrFetch } from './mod-pr-queue'
import { commitLedger } from './mod-session-write'
import { currentOwner, isCurrent } from './mod-sessions'
import { mod } from './mod-state'
import type { FetchAsk } from '../../core/domain/pr-fetch'
import { commandFindings, withMadePrs } from '../../core/runtime/command-findings'
import { pushFolders, quietPushPaths } from '../../core/domain/quiet-push'
import { withWorkIn } from '../../core/domain/session-repos'
import { runOf, sessionFolder } from './mod-commands'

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
 * "Checking for PRs…" and not on "No pull requests yet".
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

/**
 * Records the repositories a finished command pushed to or made a PR in, whose PRs a reply then links. A failed read or
 * write is dropped, since the command's own hook must still answer.
 */
export async function noteWorkPaths(m: PrCalls & Pick<Mod, 'commands'>, command: string, output: string) {
  const owner = currentOwner()
  try {
    const folder = pushFolders(command).length > 0 ? await sessionFolder(m.commands) : null
    const quiet = folder ? await quietPushPaths(runOf(m.commands), command, output, folder) : []
    const paths = [...commandFindings(command, output).workPaths, ...quiet]
    if (paths.length > 0) await m.commit(owner, s => withWorkIn(s, paths))
  } catch {
    return
  }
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

export async function pollPrs(m: PrCalls, remote = false) {
  const [away, session, isTabShown, now] = await Promise.all([
    m.atoms.away.read(),
    m.atoms.session.read(),
    isPrsTabShown(m),
    m.clock.now(),
  ])
  const poll = {
    lastFetchedAt: mod.prFetchEndedAt,
    now,
    isTabShown: isTabShown || remote,
    isAway: away.isAway && !remote,
  }
  const isFetching = isPrFetchBusy()
  if (isPrPollDue({ ...session, prViews: { ...session.prViews, isFetching } }, poll)) await m.fetchPrs(poll.isTabShown)
}
