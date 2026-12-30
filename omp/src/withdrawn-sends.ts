import type { LastAction, Session } from '../../types'
import { pressesOf } from '../../core/domain/kept-presses'
import { withMessageNotSent, withMessageWaiting } from '../../core/runtime/message-moves'
import { saveDeliveryOutcome, type CommandStore } from '../../core/runtime/remote-command-state'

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
 * `s` after Escape made omp withdraw what its follow-up queue held, and the draft that is left in the editor. omp puts a
 * withdrawn follow-up back in the editor, so a queued message whose text is in `editorText` never reached the agent. It
 * leaves the editor and waits for the person's next message. One whose text stays there, because the person changed it or
 * `canTakeOut` is false, reads Not sent. A Done notice reopens its tasks, as when omp refuses a send. If another press
 * replaced the row's action, the editor may hold the only copy of the reply.
 */
export function withdrawnSends<S extends Session>(
  s: S,
  editorText: string,
  canTakeOut: boolean,
  commands?: CommandStore,
) {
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
  const remove: Span[] = []
  for (const [x, span] of withdrawn) {
    const isCarried = ({ delivery }: LastAction) => delivery?.state === 'queued' && delivery.id === x.deliveryId
    const isWaitedFor =
      Object.values(s.lastActions).flatMap(pressesOf).some(isCarried) ||
      s.ledger.closed.some(c => c.doneNotification?.id === x.deliveryId)
    if (isWaitedFor && span.whole) remove.push(span)
    if (!isWaitedFor && x.commandIds?.length) replaced.push(x)
  }
  // The person's next message holds a text that stays in the editor, so nothing else may give it to the agent.
  const state = [...withdrawn].reduce((x, [{ deliveryId }, span]) => {
    if (deliveryId === null) return x
    const move = canTakeOut && span.whole ? withMessageWaiting : withMessageNotSent

    return move(x, deliveryId, STOPPED_BEFORE_READ)
  }, s)

  for (const { start, end } of remove.sort((a, b) => b.start - a.start)) {
    editorText =
      start === 0
        ? editorText.slice(end + SEPARATOR.length)
        : editorText.slice(0, start - SEPARATOR.length) + editorText.slice(end)
  }
  return { state, editorText, report }
}
