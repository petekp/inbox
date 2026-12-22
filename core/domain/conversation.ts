import type { Exchange } from '../../types'
import { clip, clipMiddle } from './text'

const NL = '\n'

const TRANSCRIPT_MAX = 80_000

const PERSON_MESSAGE_MAX = 6000

const AGENT_MESSAGE_MAX = 24_000

/**
 * One message of a conversation, as the inbox model reads it. `activity` holds a line for each thing the agent did
 * after its text. A text marked `isVerbatim` is already the line to show, so it is not cut to the message limit.
 */
export type Turn = { role: 'person' | 'agent'; text: string; activity: string[]; isVerbatim?: true }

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
        lines.push(`Person: ${turn.isVerbatim ? text : clip(text, PERSON_MESSAGE_MAX)}`)
      continue
    }
    if (text) lines.push(`Agent: ${turn.isVerbatim ? text : clipMiddle(text, AGENT_MESSAGE_MAX, 8000)}`)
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
 * Another agent's message, as the person's message carries it. A message the conversation cut before its closing tag
 * runs to the end of the text.
 */
const AGENT_MESSAGE = /<hc from=[^>]*>[\s\S]*?(?:<\/hc>|$)/g

const count = (text: string, part: string) => text.split(part).length - 1

/** Whether `text` has an agent's message whose closing tag has not come yet. */
const isInAgentMessage = (text: string) => count(text, '<hc from=') > count(text, '</hc>')

/** Whether everything in a person's message `person` came from other agents. */
export function isAgentMessage(person: string | null): boolean {
  const text = person ?? ''

  return text.includes('<hc from=') && text.replace(AGENT_MESSAGE, '').trim() === ''
}

/**
 * The person's messages in a conversation `flattenConversation` wrote. A message runs from its "Person: " line to the
 * next line that starts a message or the agent's activity, and through every line of an agent's message it carries.
 */
function personMessages(conversation: string): string[] {
  const messages: string[][] = []
  let message: string[] | null = null
  for (const line of conversation.split(NL)) {
    if (line.startsWith('Person: ')) {
      message = [line.slice('Person: '.length)]
      messages.push(message)
    } else if (message && isInAgentMessage(message.join(NL))) message.push(line)
    else if (line.startsWith('Agent') || line === '(earlier conversation left out)') message = null
    else message?.push(line)
  }

  return messages.map(m => m.join(NL))
}

/** A conversation `flattenConversation` wrote, as exchanges: each of the person's messages, and the whole text once. */
export function conversationRead(conversation: string): Pick<Exchange, 'person' | 'reply'>[] {
  const [first = null, ...rest] = personMessages(conversation)

  return [{ person: first, reply: conversation }, ...rest.map(person => ({ person, reply: '' }))]
}
