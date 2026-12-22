import { dialogQuestions, toolActivity } from '../../core/domain/catch-up-text'
import type { DialogOutcome } from '../../core/domain/catch-up-text'
import type { DialogQuestion } from '../../types'
import { formQuestions } from './ask-form'
import { permissionText } from '../../core/domain/permission-text'

/** The activity line for an omp tool call, through the names the shared `toolActivity` knows. */
export function activityOf(tool: string, input: Record<string, unknown>): string | null {
  switch (tool) {
    case 'bash':
      return toolActivity('Bash', { command: input.command, run_in_background: input.async === true })
    case 'edit':
    case 'write':
      return toolActivity('Edit', { file_path: input.path ?? input.file_path })
  }

  return null
}

/** What an omp tool call asks permission for, as the permission row's title "Allow …?" takes it, through the shared `permissionText`. */
export function permissionOf(tool: string, input: Record<string, unknown>): string {
  const file = typeof (input.path ?? input.file_path) === 'string' ? (input.path ?? input.file_path) : undefined
  switch (tool) {
    case 'bash':
      return (typeof input.description === 'string' && input.description) ||
        (typeof input.command === 'string' && input.command)
        ? permissionText('Bash', { description: input.description, command: input.command })
        : permissionText(tool, {})
    case 'edit':
    case 'write':
      return file ? permissionText('Edit', { file_path: file }) : permissionText(tool, {})
    case 'read':
      return file ? permissionText('Read', { file_path: file }) : permissionText(tool, {})
    case 'grep':
    case 'glob':
      return typeof input.pattern === 'string' && input.pattern
        ? permissionText('Grep', { pattern: input.pattern, ...(file ? { path: file } : {}) })
        : permissionText(tool, {})
  }

  return permissionText(tool, input)
}

/**
 * The questions of an `ask` call. omp 18.18.2 and older take `questions[]`, which saved sessions still hold. omp
 * 18.18.3 and later take one HTML form as `html`.
 */
export function askQuestions(input: Record<string, unknown>): DialogQuestion[] {
  if (Array.isArray(input.questions)) return dialogQuestions(input.questions)

  return typeof input.html === 'string' ? dialogQuestions(formQuestions(input.html)) : []
}

/**
 * The answers of a submitted form, from omp 18.18.3's `details.answers`, in the `"question"="answer"` form Claude's
 * dialog tool gives. Null when the details hold no answered field.
 */
function formAnswerText(answers: unknown): string | null {
  const answered = (Array.isArray(answers) ? answers : []).flatMap((a: { question?: unknown; answer?: unknown }) =>
    typeof a?.question === 'string' && typeof a.answer === 'string' && a.answer.trim() !== ''
      ? [`"${a.question}"="${a.answer.trim()}"`]
      : [],
  )

  return answered.length > 0 ? answered.join(', ') : null
}

/**
 * How an `ask` dialog ended, from its tool result. A cancel is an error result, or one with no text. Null when omp
 * showed no form: from omp 18.18.3, a form with no named control comes back at once with no answers.
 */
export function askOutcome(event: {
  content: { type: string; text?: string }[]
  isError: boolean
  details?: unknown
}): DialogOutcome | null {
  const details = (event.details ?? {}) as { timedOut?: unknown; answers?: unknown; chatRedirect?: unknown }
  const text = event.content.flatMap(b => (b.type === 'text' && b.text ? [b.text] : [])).join('\n')
  // Only omp 18.18.2 and older set `chatRedirect`, on the result of "Chat about this".
  if (event.isError || text === '' || details.chatRedirect === true) return { kind: 'dismissed' }
  if (Array.isArray(details.answers) && details.answers.length === 0) return null
  const answer = formAnswerText(details.answers) ?? text

  return { kind: details.timedOut === true ? 'timed-out' : 'answered', answer }
}

/** Whether a message is the result of an ask dialog the person dismissed. */
export function isDismissedAsk(message: unknown): boolean {
  const m = message as { role?: unknown; toolName?: unknown; content?: unknown; isError?: unknown; details?: unknown }

  return (
    m?.role === 'toolResult' &&
    m.toolName === 'ask' &&
    Array.isArray(m.content) &&
    askOutcome({ content: m.content, isError: m.isError === true, details: m.details })?.kind === 'dismissed'
  )
}
