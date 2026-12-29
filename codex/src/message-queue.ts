// Codex's queue of messages for a chat: what `codex queue` adds, and when the person typed into it.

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

/** When Codex made the queue entry `id`. Its first 48 bits hold the time in milliseconds, or 0 when they do not. */
const madeAt = (id: string): number =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(id) ? Number.parseInt(id.slice(0, 13).replace('-', ''), 16) : 0

/**
 * When the oldest message that waits in the chat's queue, and is none of `own`, was put there: `Infinity` when there is
 * none, and 0 when Codex does not say.
 */
export async function typedIntoQueueAt(cli: string, threadId: string, own: readonly string[]): Promise<number> {
  const ownTexts = new Set(own.map(text => text.trim()))
  const typedAt = await withAppServer(
    cli,
    async call => {
      let oldest = Number.POSITIVE_INFINITY
      let cursor: string | null = null
      do {
        const page = (await call('thread/queue/list', { threadId, cursor })) as {
          data: { id: string; input?: { text?: string }[] }[]
          nextCursor?: string | null
        }
        const typed = page.data.filter(({ input }) => !ownTexts.has((input?.[0]?.text ?? '').trim()))
        oldest = Math.min(oldest, ...typed.map(({ id }) => madeAt(id)))
        cursor = page.nextCursor ?? null
      } while (cursor !== null)

      return oldest
    },
    { timeoutMs: QUEUE_CALL_MS, isExperimental: true },
  )

  return typedAt ?? 0
}
