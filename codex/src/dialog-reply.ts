// The form the Codex app gives a person's answer to a dialog question: writing an inbox answer in it, and reading the
// answers a user message gives in it.

import { answeredAgainText } from '../../core/domain/inbox-text'
import { messages } from '../../core/domain/press-messages'
import type { DialogLink, Item } from '../../types'

/** The tool Codex calls to open a dialog of questions, as its rollout names the call. */
export const DIALOG_TOOL = 'request_user_input_async'

/**
 * The message the Codex app sends when the person answers a dialog question. The app counts the question answered
 * and closes the dialog only when a user message's whole text, trimmed, is this form and names the question's id.
 */
function dialogReply(link: DialogLink, answer: string): string {
  const questionItemId = JSON.stringify([DIALOG_TOOL, link.callId, link.index])

  return replyForm([{ questionItemId, question: link.question, answer }])
}

const replyForm = (replies: object[]) =>
  `<send_user_message_question_reply>\n${JSON.stringify(replies)}\n</send_user_message_question_reply>`

const REPLY_FORM = /^<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>$/

/** The answer to the dialog question at `index` of the call `callId`. */
type DialogAnswer = { callId: string; index: number; answer: string }

function parsed(text: unknown): unknown {
  if (typeof text !== 'string') return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** The answers a user message gives in the form `dialogReply` writes. Any other message gives none. */
export function dialogAnswersOf(text: string): DialogAnswer[] {
  const replies = parsed(REPLY_FORM.exec(text.trim())?.[1])
  if (!Array.isArray(replies)) return []

  return replies.flatMap(reply => {
    const { questionItemId, answer } = (reply ?? {}) as { questionItemId?: unknown; answer?: unknown }
    const id = parsed(questionItemId)
    const isQuestionId =
      Array.isArray(id) && id[0] === DIALOG_TOOL && typeof id[1] === 'string' && typeof id[2] === 'number'

    return isQuestionId && typeof answer === 'string'
      ? [{ callId: id[1] as string, index: id[2] as number, answer }]
      : []
  })
}

/** Two messages that answer one question as one. When `later` answers a dialog, the whole message keeps that form. */
export function answeredAgain(earlier: string, later: string): string {
  const [first] = dialogAnswersOf(earlier)
  const before = first?.answer ?? earlier
  if (dialogAnswersOf(later).length === 0) return answeredAgainText(before, later)
  const replies = parsed(REPLY_FORM.exec(later.trim())?.[1]) as { answer: string }[]

  return replyForm(replies.map(reply => ({ ...reply, answer: answeredAgainText(before, reply.answer) })))
}

/** An answer to a question linked to an open dialog question goes in the dialog's form, which closes the dialog. */
export function answerMessage(item: Item, answer: string): string {
  return item.dialog ? dialogReply(item.dialog, answer) : messages.answer(item, answer)
}
