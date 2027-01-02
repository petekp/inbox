import { isSubmittedDraft } from './client-recovery'
import type { Args, Result } from './app.contract.d.ts'

type Draft = Args<'planReplies'>[0]['drafts'][number]

const oneLine = (text: string) => text.trim().replace(/\s+/g, ' ')
const hasUnsentText = (d: Draft) => d.text.trim() !== '' && d.text !== d.start

/**
 * What Saved replies lists: each draft the person changed and did not send, and each reply whose delivery is not
 * confirmed. It leaves out words the page already shows, in the open field or on the settled row the reply closed.
 */
export function planReplies([input]: Args<'planReplies'>): Result<'planReplies'> {
  const { drafts, sent, session, openDraft, isDeliveryStuck, doubted, settled } = input
  const isUnconfirmed = (d: Draft) => sent.some(reply => isSubmittedDraft(d, reply))
  const lines = drafts
    .filter(d => d.session === session)
    .flatMap(d => {
      const isOpen = d.id === openDraft
      const feedback = oneLine(settled.find(row => row.id === d.row)?.feedback ?? '')
      const line = { draft: d.id, title: d.title }
      const isSent = isUnconfirmed(d)
      const unsent = !isOpen && !isSent && hasUnsentText(d) ? [{ ...line, id: d.id, text: d.text, isSent: false }] : []
      const isInDoubt = isDeliveryStuck || sent.some(reply => reply.draft === d.id && doubted.includes(reply.id))
      const isGoalOnPage = isSent && d.row === 'goal' && (isOpen || !isInDoubt)
      if (isGoalOnPage || (isOpen && !isDeliveryStuck)) return unsent
      const isOnRow = (text: string) => feedback.includes(oneLine(text))
      const words = new Set(sent.flatMap(({ draft, text }) => (draft === d.id && !isOnRow(text) ? [text] : [])))

      return [...unsent, ...[...words].map((text, i) => ({ ...line, id: `${d.id}:sent-${i}`, text, isSent: true }))]
    })

  return { lines, sessions: [...new Set(drafts.filter(hasUnsentText).map(d => d.session))] }
}
