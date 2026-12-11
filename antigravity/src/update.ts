import { flattenConversation } from '../../core/domain/conversation'
import { screenText } from '../../core/domain/inbox-text'
import type { DelegateSession } from '../../core/remote/hc-terminals'
import { viewedTab } from '../../core/runtime/remote-viewers'
import { askOverConversation, orderedKeys, runUpdates as runSessionUpdates } from '../../core/runtime/session-host'
import type { Ask } from '../../core/runtime/session-host'
import { refreshStatus as refreshSessionStatus } from '../../core/runtime/status-records'
import type { StatusRecords } from '../../core/runtime/status-records'
import { screenTabOf } from '../../core/view/tabs'
import type { ShownTab } from '../../core/view/tabs'
import { withLock } from '../../node-host/lock'
import { statePath } from '../../node-host/session-state'
import { readViewers } from '../../node-host/viewer-files'
import { antigravityStore } from './host'
import type { OnWrite } from './host'
import { CALL_TIMEOUT_MS } from './inbox-model'
import type { AgyState } from './state'
import { ANTIGRAVITY } from './texts'
import { conversationTurns, readTranscript } from './transcript'
import { transcriptTail } from './transcript-file'

/** The end of a transcript the catch-up reads. The catch-up keeps only the conversation's last part anyway. */
const CATCH_UP_BYTES = 8 * 1024 * 1024

/** How long a Status call waits for the earlier ones: a few calls at their longest. */
const RESULTS_WAIT_MS = 4 * CALL_TIMEOUT_MS
/** Keeps one process's Status calls in the order they arrived. The file lock orders them across processes. */
const resultsOrder = orderedKeys()

/** Runs `fn` once the session's earlier Status calls have finished, in this process and in any other. */
const inOrderFor =
  (dir: string, sessionId: string) =>
  <T>(fn: () => Promise<T>): Promise<T> =>
    resultsOrder.run(statePath(dir, sessionId), () =>
      withLock(`${statePath(dir, sessionId)}.results`, fn, RESULTS_WAIT_MS),
    )

/** What the inbox model reads about the Herdr look beside the conversation: open when a viewer of it is live. */
async function screenOf(dir: string, sessionId: string, now: number): Promise<string> {
  const tab = viewedTab((await readViewers(dir, sessionId)).leases, now)

  return screenText(ANTIGRAVITY, tab !== null, tab === null ? null : screenTabOf(tab as ShownTab))
}

/** The conversation agy saved for the session, as the catch-up reads it, or null when it cannot be read. */
async function conversationOf(s: AgyState, log: (text: string) => void): Promise<string | null> {
  if (!s.transcriptPath) return null
  const tail = await transcriptTail(s.transcriptPath, CATCH_UP_BYTES).catch((err: unknown) => {
    log(`agy transcript not read: ${err instanceof Error ? err.message : String(err)}`)
    return null
  })
  if (tail === null) return null
  const read = readTranscript(tail.text, { isTail: tail.isTail })
  if (read.unreadable > 0) log(`agy transcript: ${read.unreadable} lines not read`)

  return flattenConversation(conversationTurns(read.steps))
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
    ...antigravityStore(dir, sessionId, now, onWrite),
    ask,
    names: ANTIGRAVITY,
    inOrder: inOrderFor(dir, sessionId),
    records,
  })

/** Runs the session's pending updates, or catches up over agy's saved conversation when the ledger may have missed a turn. */
export const runUpdates = (
  dir: string,
  sessionId: string,
  ask: Ask,
  now: () => number,
  onWrite?: OnWrite,
  records?: StatusRecords,
  delegate: () => Promise<DelegateSession | null> = async () => null,
  log: (text: string) => void = () => undefined,
): Promise<void> => {
  const store = antigravityStore(dir, sessionId, now, onWrite)

  return runSessionUpdates({
    ...store,
    ask,
    names: ANTIGRAVITY,
    inOrder: inOrderFor(dir, sessionId),
    records,
    delegate,
    catchUp: async s =>
      askOverConversation(
        { ask, now: store.now },
        ANTIGRAVITY,
        s,
        await screenOf(dir, sessionId, now()),
        await conversationOf(s, log),
      ),
  })
}
