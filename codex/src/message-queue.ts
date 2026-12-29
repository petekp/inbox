// Codex's queue of messages for a chat: what `codex queue` adds, and what the app-server takes out and lists.

import type { Run } from '../../core/domain/gh'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { withAppServer } from './app-server'
import type { AppServerCall } from './app-server'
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

/** What Codex's queue did with a message: gave it, no longer had it, or kept it. */
export type TakeOutcome = 'taken' | 'gone' | 'left'

/**
 * Takes messages out of the chat's queue, in order. Codex tells one caller alone that it deleted a message, so one
 * process alone gets `taken` for it. A message whose text the person changed in Codex's queue is left there, with every
 * one after it. One that is missing from the answer may be in either place.
 */
export async function takeFromQueue(
  cli: string,
  threadId: string,
  messages: readonly { queuedId: string; text: string }[],
): Promise<Map<string, TakeOutcome>> {
  const outcomes = new Map<string, TakeOutcome>()
  await withAppServer(
    cli,
    async call => {
      const queue = await listed(call, threadId)
      const isChanged = (m: { queuedId: string; text: string }) =>
        queue.has(m.queuedId) && queue.get(m.queuedId)?.trim() !== m.text.trim()
      const firstChanged = messages.findIndex(isChanged)
      const stop = firstChanged < 0 ? messages.length : firstChanged
      for (const { queuedId } of messages.slice(stop)) outcomes.set(queuedId, 'left')
      for (const { queuedId } of messages.slice(0, stop)) {
        const params = { threadId, queuedSubmissionId: queuedId }
        const answer = (await call('thread/queue/delete', params)) as { deleted?: unknown }
        if (typeof answer?.deleted === 'boolean') outcomes.set(queuedId, answer.deleted ? 'taken' : 'gone')
      }
    },
    { timeoutMs: QUEUE_CALL_MS, isExperimental: true },
  )

  return outcomes
}

/** The ids of the messages in the chat's queue. Null when Codex cannot say. */
export function queuedIds(cli: string, threadId: string): Promise<ReadonlySet<string> | null> {
  return withAppServer(cli, async call => new Set((await listed(call, threadId)).keys()), {
    timeoutMs: QUEUE_CALL_MS,
    isExperimental: true,
  })
}

/** Each queued message's text by its id. A message with anything but one text has none. */
async function listed(call: AppServerCall, threadId: string): Promise<Map<string, string | undefined>> {
  const queue = new Map<string, string | undefined>()
  let cursor: string | null = null
  do {
    const page = (await call('thread/queue/list', { threadId, cursor })) as {
      data: { id: string; input?: { type?: string; text?: string }[] }[]
      nextCursor?: string | null
    }
    for (const { id, input } of page.data) queue.set(id, input?.length === 1 ? input[0]?.text : undefined)
    cursor = page.nextCursor ?? null
  } while (cursor !== null)

  return queue
}
