import type { Session } from '../../types'
import { reopenedOnRefusal } from '../../core/runtime/remote-command-state'
import { refuseDoneNotification, withFailure } from '../../core/view/press-reducer'

/** Why a press reads Not sent when Escape stopped the run before omp gave the agent its message. */
const STOPPED_BEFORE_READ = 'the run stopped before the agent read it'

/** The slice of omp's extension context that reads and sets the person's editor. */
export type EditorContext = { hasUI: boolean; ui: { getEditorText(): string; setEditorText(text: string): void } }

/**
 * `s` with each press message that omp withdrew from its follow-up queue marked Not sent, and the texts withdrawn. omp
 * puts a follow-up that Escape withdraws back in the editor, so a queued message whose text is in `editorText` never
 * reached the agent. An answer it carried reopens its question, and a Done notice it carried counts as not told, as
 * when omp refuses a send. Its row offers Retry.
 */
export function withdrawnSends<S extends Session>(s: S, editorText: string): { state: S; texts: string[] } {
  const withdrawn = s.sent.filter(
    x => x.deliveryId !== null && x.phase === 'accepted' && editorText.includes(x.text.trim()),
  )
  if (withdrawn.length === 0) return { state: s, texts: [] }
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
    lastActions = notified.reduce(
      (actions, c) => withFailure(actions, [c.id], c.at, STOPPED_BEFORE_READ, x.deliveryId ?? undefined),
      lastActions,
    )
    if (x.deliveryId !== null) ledger = refuseDoneNotification(ledger, x.deliveryId, STOPPED_BEFORE_READ)
  }

  return {
    state: { ...s, lastActions, ledger, told, sent: s.sent.filter(x => !withdrawn.includes(x)) },
    texts: withdrawn.map(x => x.text.trim()),
  }
}

/**
 * Takes each of `texts` back out of the editor. They were written for the agent, and the row's Retry sends them again,
 * so leaving them would let one answer go twice. Anything else the editor holds stays.
 */
export function takeOutOfEditor(ctx: EditorContext, texts: string[]) {
  if (!ctx.hasUI || texts.length === 0) return
  const before = ctx.ui.getEditorText()
  const after = texts.reduce((text, sent) => text.replace(sent, ''), before).trim()
  if (after !== before) ctx.ui.setEditorText(after)
}
