import { flattenConversation } from '../../core/domain/conversation'
import { screenText } from '../../core/domain/inbox-text'
import type { DelegateSession } from '../../core/remote/hc-terminals'
import type { SessionsBelow } from '../../core/domain/ask-match'
import type { SessionPreviews } from '../../core/runtime/preview-pages'
import { isTabOpen } from '../../core/runtime/mcp-tab'
import { viewedTab } from '../../core/runtime/remote-viewers'
import { askOverConversation, runUpdates as runSessionUpdates } from '../../core/runtime/session-host'
import type { Ask } from '../../core/runtime/session-host'
import { refreshStatus as refreshSessionStatus } from '../../core/runtime/status-records'
import type { StatusRecords } from '../../core/runtime/status-records'
import { screenTabOf } from '../../core/view/tabs'
import type { ShownTab } from '../../core/view/tabs'
import { tellAway as tellSessionAway } from '../../core/runtime/away-calls'
import { savedViewers } from '../../node-host/away-watch'
import { statusCallsInOrder } from '../../node-host/session-state'
import { readViewers } from '../../node-host/viewer-files'
import type { OnWrite } from './host'
import { CALL_TIMEOUT_MS } from './call-timeout'
import { agyStore } from './state'
import { ANTIGRAVITY, ANTIGRAVITY_DESKTOP } from './texts'
import { conversationTurns } from './transcript'
import { readTranscriptSteps } from './transcript-file'

/** The end of a transcript the catch-up reads. The catch-up keeps only the conversation's last part anyway. */
const CATCH_UP_BYTES = 8 * 1024 * 1024

/** How long a Status call waits for the earlier ones: a few calls at their longest. */
const RESULTS_WAIT_MS = 4 * CALL_TIMEOUT_MS

async function screenOf(dir: string, sessionId: string, now: number): Promise<string> {
  const [viewers, saved] = await Promise.all([readViewers(dir, sessionId), agyStore.readState(dir, sessionId)])
  const tab = viewedTab(viewers.leases, now)
  if (tab !== null) return screenText(ANTIGRAVITY, true, screenTabOf(tab as ShownTab))
  const isDesktopOpen = isTabOpen(saved.tabSeenAt, now)

  return screenText(
    isDesktopOpen ? ANTIGRAVITY_DESKTOP : ANTIGRAVITY,
    isDesktopOpen,
    isDesktopOpen ? screenTabOf(saved.shownTab) : null,
  )
}

/** Runs the Status call that a hook claimed for the running turn. */
export const refreshStatus = (
  dir: string,
  sessionId: string,
  ask: Ask,
  now: () => number,
  onWrite?: OnWrite,
  records?: StatusRecords,
): Promise<void> =>
  refreshSessionStatus({
    ...agyStore.sessionStore(dir, sessionId, now, onWrite),
    ask,
    names: ANTIGRAVITY,
    inOrder: statusCallsInOrder(dir, sessionId, RESULTS_WAIT_MS),
    records,
  })

/** Tells the person who is away, or just came back, what changed, when a call is due. It runs no other update. */
export const tellAway = (
  dir: string,
  sessionId: string,
  ask: Ask,
  now: () => number,
  onWrite?: OnWrite,
): Promise<void> =>
  tellSessionAway({
    ...agyStore.sessionStore(dir, sessionId, now, onWrite),
    ask,
    inOrder: statusCallsInOrder(dir, sessionId, RESULTS_WAIT_MS),
    viewers: savedViewers(dir, sessionId),
  })

/** Runs the session's pending updates, or catches up over agy's saved conversation when the ledger may have missed a turn. */
export const runUpdates = async (
  dir: string,
  sessionId: string,
  ask: Ask,
  now: () => number,
  onWrite?: OnWrite,
  records?: StatusRecords,
  delegate: () => Promise<DelegateSession | null> = async () => null,
  log: (text: string) => void = () => undefined,
  sessionsBelow?: () => Promise<SessionsBelow>,
  previews?: SessionPreviews,
): Promise<void> => {
  const store = agyStore.sessionStore(dir, sessionId, now, onWrite)

  const inOrder = statusCallsInOrder(dir, sessionId, RESULTS_WAIT_MS)

  await runSessionUpdates({
    ...store,
    ask,
    names: ANTIGRAVITY,
    inOrder,
    records,
    delegate,
    ...(sessionsBelow ? { sessionsBelow } : {}),
    ...(previews ? { previews } : {}),
    catchUp: async (s, canAsk) => {
      const steps = await readTranscriptSteps(s.transcriptPath, CATCH_UP_BYTES, log)

      return askOverConversation(
        { ask, now: store.now },
        ANTIGRAVITY,
        s,
        await screenOf(dir, sessionId, now()),
        steps ? flattenConversation(conversationTurns(steps)) : null,
        canAsk,
      )
    },
  })
  await tellAway(dir, sessionId, ask, now, onWrite)
}
