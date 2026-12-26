import type { Session } from '../../types'
import { reopenedOnRefusal, saveDeliveryOutcome, type CommandStore } from '../../core/runtime/remote-command-state'
import { reopenRefusedDone, withFailure } from '../../core/view/press-reducer'

/** Why a press reads Not sent when Escape stopped the run before omp gave the agent its message. */
const STOPPED_BEFORE_READ = 'the run stopped before the agent read it'

/** The slice of omp's extension context that reads and sets the person's editor. */
export type EditorContext = { hasUI: boolean; ui: { getEditorText(): string; setEditorText(text: string): void } }

// omp joins restored queue entries and the pre-existing draft with a blank line.
const SEPARATOR = '\n\n'

function withoutEntry(editor: string, text: string): string | null {
  if (!text) return null
  const index = (SEPARATOR + editor + SEPARATOR).indexOf(SEPARATOR + text + SEPARATOR)
  if (index < 0) return null
  if (index === 0) return editor.slice(text.length + SEPARATOR.length)
  return editor.slice(0, index - SEPARATOR.length) + editor.slice(index + text.length)
}

/**
 * `s` with each press message that omp withdrew from its follow-up queue marked Not sent, and the remaining draft. omp
 * puts a follow-up that Escape withdraws back in the editor, so a queued message whose text is in `editorText` never
 * reached the agent. An answer it carried reopens its question, and a Done notice it carried reopens its tasks, as when
 * omp refuses a send. If another press replaced the row's action, the editor may hold the only copy of the reply.
 */
export function withdrawnSends<S extends Session>(s: S, editorText: string, commands?: CommandStore) {
  let unmatched = editorText
  const withdrawn = new Set<Session['sent'][number]>()
  for (const send of s.sent) {
    if (send.deliveryId === null || send.phase !== 'accepted') continue
    const rest = withoutEntry(unmatched, send.text)
    if (rest !== null) unmatched = rest
    else {
      // A person can edit around a restored entry before agent_end. Only whole entries leave the editor.
      const at = send.text ? unmatched.indexOf(send.text) : -1
      if (at < 0) continue
      unmatched = unmatched.slice(0, at) + unmatched.slice(at + send.text.length)
    }
    withdrawn.add(send)
  }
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
  for (const x of withdrawn) {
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
    if (rows.length || notified.length) editorText = withoutEntry(editorText, x.text) ?? editorText
    else if (x.commandIds?.length) replaced.push(x)
    lastActions = notified.reduce(
      (actions, c) => withFailure(actions, [c.id], c.at, STOPPED_BEFORE_READ, x.deliveryId ?? undefined),
      lastActions,
    )
    if (x.deliveryId !== null) ledger = reopenRefusedDone(ledger, x.deliveryId)
  }

  return {
    state: { ...s, lastActions, ledger, told, sent: s.sent.filter(x => !withdrawn.has(x)) },
    editorText,
    report,
  }
}
