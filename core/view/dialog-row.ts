import type { Dialog } from '../../types'
import { dialogWaitText } from './band'
import type { RowView } from './rows'
import type { SessionView } from './session-view'
import { withToolInWords } from '../domain/claude-tool-words'
import { askedAction } from '../domain/permission-text'
import { drawableText } from '../domain/text'

/**
 * The agent's own dialog that waits on the person, as a host knows it. `text` is null from a Herdr publisher that
 * names only the dialog's kind.
 */
export type OpenDialog = Pick<Dialog, 'kind' | 'command'> & { text: string | null }

/**
 * The id of the dialog's row. Each dialog gets its own, so a fold of one dialog's row does not carry to the next. No
 * ledger item, finding or PR row id starts with `dialog:`.
 */
export function dialogRowId(dialog: OpenDialog): string {
  return `dialog:${dialog.kind}:${dialog.text ?? ''}`
}

/** What the dialog asks, in one line: "Allow Claude to edit README.md?" for a permission, else the question. */
export function dialogTitle(dialog: Pick<Dialog, 'kind' | 'text'>): string {
  return drawableText(dialog.kind === 'permission' ? `Allow ${dialog.text}?` : dialog.text)
}

/** The dialog's title for a narrow line beside the agent's own name, as Herdr's sidebar: "Allow: edit README.md?". */
export function dialogLine(dialog: Pick<Dialog, 'kind' | 'text'>): string {
  return dialog.kind === 'permission' ? drawableText(`Allow: ${askedAction(dialog.text)}?`) : dialogTitle(dialog)
}

/**
 * The Asks row of the agent's own dialog: what it asks, the command it is for when the title does not quote it, and
 * where to answer it. It has no presses, since the answer goes in the dialog and no host lets the inbox answer or focus it.
 */
function dialogRow(dialog: OpenDialog, agent: string): RowView {
  const { kind, text } = dialog
  const title = text ? dialogTitle({ kind, text }) : dialogWaitText(agent, kind)

  return {
    id: dialogRowId(dialog),
    type: 'dialog',
    number: null,
    title: kind === 'permission' ? withToolInWords(title, agent) : title,
    at: null,
    detail: null,
    fileName: null,
    replyKind: 'answer',
    item: null,
    finding: null,
    steps: [],
    otherMachine: null,
    state: { is: 'open' },
    openAgeAt: null,
    feedback: null,
    hasResponse: false,
    actions: [],
    optionDescriptions: [],
    commandLine: dialog.command ? drawableText(dialog.command) : null,
    holdsUpLine: null,
    contextLine: `Answer in ${agent}'s dialog.`,
    pointLines: null,
  }
}

/**
 * `view` with the agent's open dialog as the first row of the Asks tab's questions, since the agent is blocked on it.
 * It counts in no tab, group or band count: those count the inbox's own asks, and the band names the dialog itself.
 */
export function withDialogRow(view: SessionView, dialog: OpenDialog | null, agent: string): SessionView {
  return dialog ? withFirstQuestions(view, [dialogRow(dialog, agent)]) : view
}

/** `view` with the dialog's row that `shown` draws, for a tab that builds its view again without asking the host. */
export function withShownDialogRow(view: SessionView, shown: SessionView): SessionView {
  return withFirstQuestions(
    view,
    shown.needsYou.questions.filter(row => row.type === 'dialog'),
  )
}

function withFirstQuestions(view: SessionView, rows: readonly RowView[]): SessionView {
  if (rows.length === 0) return view

  return { ...view, needsYou: { ...view.needsYou, questions: [...rows, ...view.needsYou.questions] } }
}
