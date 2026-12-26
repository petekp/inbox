import type { Turn } from '../../core/domain/conversation'
import { dialogActivity, type DialogOutcome } from '../../core/domain/catch-up-text'
import { clip } from '../../core/domain/text'
import { activityOf, askOutcome, askQuestions } from './tool-calls'
import type { Stop } from '../../types'
import { withApiError } from '../../core/domain/stops'
import type { HostDeps } from './host'

/** The text blocks of a message's content, joined. */
export function textOfBlocks(content: unknown): string {
  if (!Array.isArray(content)) return ''

  return content
    .flatMap((b: { type?: unknown; text?: unknown }) =>
      b.type === 'text' && typeof b.text === 'string' ? [b.text] : [],
    )
    .join('\n')
}

export type Reply = {
  role?: unknown
  content?: unknown
  stopReason?: unknown
  errorMessage?: unknown
  errorStatus?: unknown
}

export function lastAssistant(messages: readonly unknown[]): Reply | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i] as Reply | undefined
    if (m?.role === 'assistant' && Array.isArray(m.content)) return m
  }

  return null
}

function apiErrorDetail(status: number | undefined, message: string): string {
  if (status === 429) return 'rate_limit'
  if (status === 503 || status === 529) return 'overloaded'
  if (status !== undefined) return String(status)

  return clip(message.split('\n')[0]?.trim() || 'no status', 60)
}

/** Why a turn stopped, from its last assistant message. Null when the turn did not end on an error. */
export async function stopOf(
  reply: Reply | null,
  isUsageLimit: HostDeps['isUsageLimit'],
  at: number,
): Promise<Stop | null> {
  if (reply?.stopReason !== 'error') return null
  const message = typeof reply.errorMessage === 'string' ? reply.errorMessage : ''
  const status = typeof reply.errorStatus === 'number' ? reply.errorStatus : undefined
  const detail = status === undefined ? '' : String(status)
  if (await isUsageLimit(status, message).catch(() => false))
    return { kind: 'usage-limit', apiError: null, detail, resets: null, at }
  if (status === 401 || status === 403) return { kind: 'sign-in', apiError: null, detail, resets: null, at }

  return withApiError({ kind: 'api-error', detail: apiErrorDetail(status, message), resets: null, at })
}

/** The text of a user message. */
export function userText(content: unknown): string {
  return typeof content === 'string' ? content : textOfBlocks(content)
}

type Entry = { type?: unknown; message?: Message }

type Message = {
  role?: unknown
  content?: unknown
  synthetic?: unknown
  command?: unknown
  toolCallId?: unknown
  isError?: unknown
  details?: unknown
}

function recordedAsk(result: Message | undefined): DialogOutcome | null {
  if (!result) return { kind: 'open' }
  if (!Array.isArray(result.content)) throw new TypeError('An omp ask result has no content blocks.')

  return askOutcome({ content: result.content, isError: result.isError === true, details: result.details })
}

/** The conversation of a session branch as turns, from the last `/clear` on. omp's own `/new` starts another session. */
export function conversationOf(entries: readonly unknown[]): Turn[] {
  const path = entries as readonly Entry[]
  const start = path.findLastIndex(e => e.type === 'reset_boundary') + 1
  const messages: Message[] = []
  const results = new Map<string, Message>()
  for (let i = start; i < path.length; i++) {
    const entry = path[i]
    if (entry?.type !== 'message' || !entry.message) continue
    const m = entry.message
    if (m.role !== 'toolResult') messages.push(m)
    else if (typeof m.toolCallId === 'string') results.set(m.toolCallId, m)
  }

  return messages.flatMap((m): Turn[] => {
    if (m.role === 'user' && m.synthetic !== true) return [{ role: 'person', text: userText(m.content), activity: [] }]
    if (m.role === 'bashExecution' && typeof m.command === 'string')
      return [{ role: 'person', text: `$ ${m.command}`, activity: [] }]
    if (m.role !== 'assistant' || !Array.isArray(m.content)) return []
    const activity = m.content.flatMap(
      (block: { type?: unknown; id?: unknown; name?: unknown; arguments?: unknown }) => {
        if (block.type !== 'toolCall' || typeof block.name !== 'string') return []
        const input = (block.arguments ?? {}) as Record<string, unknown>
        if (block.name !== 'ask') {
          const line = activityOf(block.name, input)
          return line ? [line] : []
        }
        const outcome = recordedAsk(typeof block.id === 'string' ? results.get(block.id) : undefined)
        const line = outcome ? dialogActivity(askQuestions(input), outcome) : null

        return line ? [line] : []
      },
    )

    return [{ role: 'agent', text: textOfBlocks(m.content), activity }]
  })
}

/** A `record` or `close` result's details, which omp keeps out of the model's context. */
export type ToolDetails = { personLine: string | null }

/**
 * The line drawn under a `record` or `close` call: its person line, else the error when the call failed, else
 * nothing. A call saved before results carried details draws nothing.
 */
export function shownLine(result: {
  content: readonly { type: string; text?: string }[]
  details?: unknown
  isError?: boolean
}): string | null {
  if (result.isError) return textOfBlocks(result.content).trim() || null
  const details = result.details as Partial<ToolDetails> | null | undefined

  return typeof details?.personLine === 'string' ? details.personLine : null
}
