import type { Exchange } from '../../types'
import { CUT, sliceHead, sliceTail } from './text'

const NL = '\n'

const TRANSCRIPT_MAX = 80_000

/** How many characters of a long message's start and end the conversation keeps, by who wrote it. */
const KEPT = { person: { start: 6000, end: 0 }, agent: { start: 8000, end: 16_000 } }

const FENCE = '```'

/**
 * One message of a conversation, as the inbox model reads it. `activity` holds a line for each thing the agent did
 * after its text. A text marked `isVerbatim` is already the line to show, so it is not cut to the message limit.
 */
export type Turn = { role: 'person' | 'agent'; text: string; activity: string[]; isVerbatim?: true }

/**
 * A long message's start and end, with a mark for the part left out. A code block open on one side of the cut closes around the cut
 * mark, so it pairs with no later block. `parseReply` offers no block that holds the mark.
 */
function cutMessage(text: string, { start, end }: { start: number; end: number }): string {
  if (text.length <= start + end) return text
  const [head, tail] = [sliceHead(text, start), sliceTail(text, end)]
  const isOpen = (part: string) => part.split(FENCE).length % 2 === 0
  const mark = [CUT]
  if (isOpen(head) && !isOpen(tail)) mark.push(FENCE)
  if (isOpen(tail) && !isOpen(head)) mark.unshift(FENCE)

  return [head, ...mark, tail].join(NL)
}

/**
 * The conversation as lines, oldest first, ending with the newest that fit. A person's text that starts with
 * "inbox:" is the inbox's own note to the agent, so it is left out. When older lines do not fit, a line says so.
 */
export function flattenConversation(turns: Turn[]): string {
  const lines: string[] = []
  for (const turn of turns) {
    const text = turn.text.trim()
    if (turn.role === 'person') {
      if (text && !text.startsWith('inbox:'))
        lines.push(`Person: ${turn.isVerbatim ? text : cutMessage(text, KEPT.person)}`)
      continue
    }
    if (text) lines.push(`Agent: ${turn.isVerbatim ? text : cutMessage(text, KEPT.agent)}`)
    for (const line of turn.activity) lines.push(`Agent ${line}`)
  }
  const kept: string[] = []
  let size = 0
  for (const line of lines.reverse()) {
    size += line.length + 1
    if (size > TRANSCRIPT_MAX) {
      kept.push('(earlier conversation left out)')
      break
    }
    kept.push(line)
  }

  return kept.reverse().join(NL)
}

/**
 * The end of a person's message `cutMessage` cut, whose closing tag is in the part left out. `KEPT` keeps no end of a
 * person's message, so a blank line or nothing follows the mark.
 */
const CUT_END = `\n${CUT.replace(/[[\]]/g, '\\$&')}\n(?:${FENCE}\n)?(?=\n|$)`

/** What `hc` typed into the session in the person's place: another agent's message, or a notice that a terminal ended. */
const AGENT_MESSAGE = new RegExp(`<hc(?: [^>]*)?(?:>|$)[^]*?(</hc>|${CUT_END}|$)`, 'g')

/** The tags Claude Code puts around a longer pasted message. */
const PASTE_TAG = /<\/?pasted_content\b[^>]*(>|$)/g

// An unfinished tag consumes the remaining text unchanged. Searching again at each nested opener takes quadratic time.
function withoutAgentMessages(text: string, keepPositions: boolean): string {
  return text.replace(AGENT_MESSAGE, (message, end: string) => {
    if (!end) return message
    return keepPositions ? message.replace(/[^\n]/g, ' ') : ''
  })
}

/** A person's message `text` without the messages of other agents `hc` typed into it. */
export const withoutOtherAgents = (text: string): string => withoutAgentMessages(text, false)

/** Whether everything in a person's message `person` came from `hc`, pasted or not. */
export function isAgentMessage(person: string | null): boolean {
  const text = person ?? ''
  const typed = withoutAgentMessages(text, false)

  return typed !== text && typed.replace(PASTE_TAG, (tag, end: string) => (end ? '' : tag)).trim() === ''
}

/**
 * The person's messages in a conversation `flattenConversation` wrote. A message runs from its "Person: " line to the
 * next line that starts a message or the agent's activity, and through every line of an agent's message it carries.
 */
function personMessages(conversation: string): string[] {
  const [, ...messages] = `${NL}${conversation}`.split(`${NL}Person: `)

  return messages.map(text => {
    const typed = withoutAgentMessages(text, true)
    const agentAt = typed.indexOf(`${NL}Agent`)

    return agentAt === -1 ? text : text.slice(0, agentAt)
  })
}

/** A conversation `flattenConversation` wrote, as exchanges: each of the person's messages, and the whole text once. */
export function conversationRead(conversation: string): Pick<Exchange, 'person' | 'reply'>[] {
  const [first = null, ...rest] = personMessages(conversation)

  return [{ person: first, reply: conversation }, ...rest.map(person => ({ person, reply: '' }))]
}
