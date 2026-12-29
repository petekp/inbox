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

type Queued = { queuedId: string; text: string; row: string | null }

/** Those of `messages` that came after `m` on the same row. */
export const laterOnRow = <T extends Queued>(messages: readonly T[], m: T): T[] =>
  m.row === null ? [] : messages.slice(messages.indexOf(m) + 1).filter(x => x.row === m.row)

/**
 * Takes messages out of the chat's queue, in order, each only while it is at the head. So one stays behind anything
 * else that waits there, such as a message the person typed, and behind one whose text they changed there. One stays
 * too when a later reply on its row cannot come out with it. Codex tells one caller alone that it deleted a message, so
 * one process alone gets `taken` for it. A message that is missing from the answer may be in either place. Null when
 * Codex did not say what its queue holds, so nothing left it.
 */
export async function takeFromQueue(
  cli: string,
  threadId: string,
  messages: readonly Queued[],
): Promise<Map<string, TakeOutcome> | null> {
  let outcomes: Map<string, TakeOutcome> | null = null
  await withAppServer(
    cli,
    async call => {
      const queue = await listed(call, threadId)
      const found = new Map<string, TakeOutcome>(messages.map(m => [m.queuedId, 'left']))
      outcomes = found
      const entries = [...queue]
      const isInFront = ({ queuedId, text }: Queued, n: number) =>
        entries[n]?.[0] === queuedId && entries[n]?.[1]?.trim() === text.trim()
      const firstBehind = messages.findIndex((m, n) => !isInFront(m, n))
      const inFront = firstBehind < 0 ? messages : messages.slice(0, firstBehind)
      for (const m of messages) {
        const { queuedId } = m
        if (!queue.has(queuedId)) {
          found.set(queuedId, 'gone')
          return
        }
        if (![m, ...laterOnRow(messages, m)].every(x => inFront.includes(x))) return
        found.delete(queuedId)
        const outcome = await deleted(call, threadId, queuedId)
        if (!outcome) return
        found.set(queuedId, outcome)
        if (outcome === 'gone') return
      }
    },
    { timeoutMs: QUEUE_CALL_MS, isExperimental: true },
  )

  return outcomes
}

/**
 * Takes each of `messages` out of the chat's queue wherever it stands, unless its text changed there. One missing from the
 * answer may be in either place. Null when Codex did not say what its queue holds, so nothing left it.
 */
export async function removeFromQueue(
  cli: string,
  threadId: string,
  messages: readonly Pick<Queued, 'queuedId' | 'text'>[],
): Promise<Map<string, TakeOutcome> | null> {
  let outcomes: Map<string, TakeOutcome> | null = null
  await withAppServer(
    cli,
    async call => {
      const queue = await listed(call, threadId)
      const found = new Map<string, TakeOutcome>()
      outcomes = found
      for (const { queuedId, text } of messages) {
        const isUnchanged = queue.get(queuedId)?.trim() === text.trim()
        const outcome = !queue.has(queuedId) ? 'gone' : isUnchanged ? await deleted(call, threadId, queuedId) : 'left'
        if (outcome) found.set(queuedId, outcome)
      }
    },
    { timeoutMs: QUEUE_CALL_MS, isExperimental: true },
  )

  return outcomes
}

/** Deletes a queued message. Null when Codex's answer does not say whether it did. */
async function deleted(call: AppServerCall, threadId: string, queuedId: string): Promise<'taken' | 'gone' | null> {
  const params = { threadId, queuedSubmissionId: queuedId }
  const answer = (await call('thread/queue/delete', params)) as { deleted?: unknown }

  return typeof answer?.deleted === 'boolean' ? (answer.deleted ? 'taken' : 'gone') : null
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
