import type { Session } from '../../types'
import { reopenedOnRefusal, saveDeliveryOutcome, type CommandStore } from '../../core/runtime/remote-command-state'
import { withAnswersTakenBack } from '../../core/domain/point-answers'
import { reopenRefusedDone, sendsWithId, withFailure } from '../../core/view/press-reducer'

/** Why a press reads Not sent when Escape stopped the run before omp gave the agent its message. */
const STOPPED_BEFORE_READ = 'the run stopped before the agent read it'

/** The slice of omp's extension context that reads and sets the person's editor. */
export type EditorContext = { hasUI: boolean; ui: { getEditorText(): string; setEditorText(text: string): void } }

// omp joins restored queue entries and the pre-existing draft with a blank line.
const SEPARATOR = '\n\n'

type Span = { start: number; end: number; whole: boolean }

function matchEntry(editor: string, text: string, used: Span[]): Span | null {
  let edited: Span | null = null
  for (let start = editor.indexOf(text); start !== -1; start = editor.indexOf(text, start + 1)) {
    const end = start + text.length
    if (used.some(span => start < span.end && end > span.start)) continue
    const startsEntry =
      start === 0 || (start >= SEPARATOR.length && editor.startsWith(SEPARATOR, start - SEPARATOR.length))
    const endsEntry = end === editor.length || editor.startsWith(SEPARATOR, end)
    if (startsEntry && endsEntry) return { start, end, whole: true }
    edited ??= { start, end, whole: false }
  }
  return edited
}

// A restored reply can contain another message as a prefix or a quoted paragraph. Reserve its full span
// before matching shorter messages, even when the person edited around it before agent_end.
function matchWithdrawals(sent: Session['sent'], editor: string) {
  const matches = new Map<Session['sent'][number], Span>()
  if (!editor || !sent.length) return matches
  const candidates = sent
    .filter(x => x.deliveryId !== null && x.phase === 'accepted' && x.text.length > 0)
    .sort((a, b) => b.text.length - a.text.length)
  const used: Span[] = []
  for (const send of candidates) {
    const span = matchEntry(editor, send.text, used)
    if (!span) continue
    matches.set(send, span)
    used.push(span)
  }
  return matches
}

/**
 * `s` with each press message that omp withdrew from its follow-up queue marked Not sent, and the remaining draft. omp
 * puts a follow-up that Escape withdraws back in the editor, so a queued message whose text is in `editorText` never
 * reached the agent. An answer it carried reopens its question, and a Done notice it carried reopens its tasks, as when
 * omp refuses a send. If another press replaced the row's action, the editor may hold the only copy of the reply.
 */
export function withdrawnSends<S extends Session>(s: S, editorText: string, commands?: CommandStore) {
  const withdrawn = matchWithdrawals(s.sent, editorText)
  const replaced: Session['sent'] = []
  const report = async () => {
    for (const send of replaced) {
      if (send.deliveryId && send.commandIds?.length)
        await saveDeliveryOutcome(commands, { ids: send.commandIds, arrived: false }, send.deliveryId, {
          state: 'rejected',
          reason: STOPPED_BEFORE_READ,
        })
    }
  }
  if (!withdrawn.size) return { state: s, editorText, report }
  let { lastActions, ledger, told } = s
  const remove: Span[] = []
  for (const x of s.sent) {
    const span = withdrawn.get(x)
    if (!span) continue
    const rows = Object.keys(lastActions).filter(id => {
      const delivery = lastActions[id]?.delivery
      return delivery?.state === 'queued' && delivery.id === x.deliveryId
    })
    for (const id of rows) {
      const last = lastActions[id]
      if (!last) continue
      lastActions = withFailure(lastActions, [id], last.at, STOPPED_BEFORE_READ, x.deliveryId ?? undefined)
      ;({ ledger, told } = reopenedOnRefusal({ ledger, told }, id, last.at))
    }
    const notified = ledger.closed.filter(c => c.doneNotification?.id === x.deliveryId && !rows.includes(c.id))
    if (rows.length || notified.length) {
      if (span.whole) remove.push(span)
    } else if (x.commandIds?.length) replaced.push(x)
    lastActions = notified.reduce(
      (actions, c) => withFailure(actions, [c.id], c.at, STOPPED_BEFORE_READ, x.deliveryId ?? undefined),
      lastActions,
    )
    if (x.deliveryId !== null) ledger = reopenRefusedDone(ledger, x.deliveryId)
    if (x.deliveryId !== null)
      for (const { row, at } of sendsWithId(lastActions, x.deliveryId)) {
        lastActions = withFailure(lastActions, [row], at, STOPPED_BEFORE_READ, x.deliveryId)
        ledger = withAnswersTakenBack(ledger, row, at)
      }
  }

  for (const { start, end } of remove.sort((a, b) => b.start - a.start)) {
    editorText =
      start === 0
        ? editorText.slice(end + SEPARATOR.length)
        : editorText.slice(0, start - SEPARATOR.length) + editorText.slice(end)
  }
  return {
    state: { ...s, lastActions, ledger, told, sent: s.sent.filter(x => !withdrawn.has(x)) },
    editorText,
    report,
  }
}
