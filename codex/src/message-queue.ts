// Codex's queue of messages for a chat: what `codex queue` adds, and what the app-server takes out and lists.

import type { Run } from '../../core/domain/gh'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { withAppServer } from './app-server'
import type { SessionState } from './state'

/** How long a hook waits for the app-server, which holds the agent's next step until it answers. */
const QUEUE_CALL_MS = 5_000

/** Queues `message` for the chat. Codex starts a turn for it once the chat is idle. */
export async function queueMessage(
  run: Run,
  cli: string,
  s: Pick<SessionState, 'sessionId' | 'root'>,
  message: string,
  takesResume = false,
): Promise<SendOutcome> {
  try {
    const resume = takesResume ? ['--resume'] : []
    const r = await run([cli, 'queue', ...resume, '--thread', s.sessionId, '--message', message], {
      cwd: s.root || '/',
      timeoutMs: 15_000,
    })
    if (r.code !== 0) return { state: 'unconfirmed', reason: r.stderr.trim() || `codex queue exited ${r.code}` }
    return { state: 'accepted', queuedId: /Queued message (\S+)/.exec(r.stdout)?.[1] ?? null }
  } catch (err) {
    return { state: 'unconfirmed', reason: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Takes messages out of the chat's queue, in order, and stops at the first call that fails. Each id maps to whether
 * the message was still there, so one process alone gets true for it. An id that is missing got no answer.
 */
export async function takeFromQueue(
  cli: string,
  threadId: string,
  ids: readonly string[],
): Promise<Map<string, boolean>> {
  const taken = new Map<string, boolean>()
  await withAppServer(
    cli,
    async call => {
      for (const queuedSubmissionId of ids) {
        const answer = (await call('thread/queue/delete', { threadId, queuedSubmissionId })) as { deleted?: unknown }
        if (typeof answer?.deleted === 'boolean') taken.set(queuedSubmissionId, answer.deleted)
      }
    },
    { timeoutMs: QUEUE_CALL_MS, isExperimental: true },
  )

  return taken
}

/** The ids of the messages in the chat's queue. Null when Codex cannot say. */
export function queuedIds(cli: string, threadId: string): Promise<ReadonlySet<string> | null> {
  return withAppServer(
    cli,
    async call => {
      const ids = new Set<string>()
      let cursor: string | null = null
      do {
        const page = (await call('thread/queue/list', { threadId, cursor })) as {
          data: { id: string }[]
          nextCursor?: string | null
        }
        for (const queued of page.data) ids.add(queued.id)
        cursor = page.nextCursor ?? null
      } while (cursor !== null)

      return ids
    },
    { timeoutMs: QUEUE_CALL_MS, isExperimental: true },
  )
}
