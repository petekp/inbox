import type { SessionAppendMessage } from 'claude-code'
import type { Session } from '../../types'
import type { SentBy } from '../../core/runtime/session-turns'
import type { SendOutcome } from '../../core/runtime/session-presses'
import {
  sendsWithId,
  withAnswersReopened,
  withArrival,
  withRewrite,
  withUnconfirmed,
} from '../../core/view/press-reducer'

export function messageText(message: SessionAppendMessage): string {
  return message.content.map(b => (b.type === 'text' ? b.text : '')).join('')
}

/** A sent message no record can be matched to. Its text arriving reads unconfirmed. */
export function uncertainRecord(text: string): Session['sent'][number] {
  return {
    text,
    press: null,
    at: 0,
    row: null,
    queuedId: null,
    pressedAt: null,
    deliveryId: null,
    phase: 'uncertain',
  }
}

function isUntracked(record: Session['sent'][number]): boolean {
  return record.phase === 'uncertain' && record.deliveryId === null
}

/**
 * Adds back, as uncertain, the sent record an older build lost for a row's queued message. It marks the row unconfirmed,
 * and opens the question that message answered.
 */
export function withLostSendsUncertain<S extends Session>(s: S): S {
  const lost = Object.entries(s.lastActions).flatMap(([row, action]) => {
    const delivery = action.delivery
    return /^[if]\d+$/.test(row) &&
      delivery?.state === 'queued' &&
      !s.sent.some(x =>
        delivery.id ? x.deliveryId === delivery.id : x.text === delivery.message && x.pressedAt === action.at,
      )
      ? [delivery]
      : []
  })
  const texts = lost.map(delivery => delivery.message)
  const fresh = texts.filter(text => !s.sent.some(x => isUntracked(x) && x.text === text))
  const lostIds = lost.flatMap(({ id }) => (id ? [id] : []))

  return lostIds.reduce(withAnswersReopened, {
    ...s,
    sent: [...s.sent, ...fresh.map(uncertainRecord)],
    lastActions: texts.reduce((actions, text) => withUnconfirmed(actions, text), s.lastActions),
  })
}

// Another plugin can rewrite a submitted message. Its final text may arrive in session.append before submit returns.
let sequence = 0
const submitting = new Set<number>()
const stored = new Map<string, { count: number; deliveryId: string | null }>()

export function beginSubmission(): number {
  const since = ++sequence
  submitting.add(since)
  return since
}

export function endSubmission(since: number) {
  submitting.delete(since)
  const first = submitting.values().next()
  if (first.done) stored.clear()
  else for (const [text, row] of stored) if (row.count <= first.value) stored.delete(text)
}

export function forgetStored() {
  submitting.clear()
  stored.clear()
}

export function noteStored(text: string): number {
  const count = ++sequence
  if (submitting.size > 0) stored.set(text, { count, deliveryId: null })

  return count
}

export function storedSince(text: string, since: number) {
  const row = stored.get(text)
  return row && row.count > since && submitting.has(since) ? row : null
}

/**
 * Matches the stored prompt row `count` to the message a press sent. A message matches while its send is still
 * running too, since Claude Code stores the row before `$.prompt.submit` returns. When an older build's untracked
 * send has the same text, the row confirms nothing, so it reads unconfirmed.
 */
export function arrived(s: Session, text: string, count: number): { state: Session; sentBy: SentBy } {
  const tracked = s.sent.filter(x => !isUntracked(x))
  const index = tracked.findIndex(x => x.text === text)
  const match = tracked[index]
  if (!match || s.sent.some(x => isUntracked(x) && x.text === text)) {
    return {
      state: {
        ...s,
        sent: match ? s.sent.filter(x => x !== match) : s.sent,
        lastActions: withUnconfirmed(s.lastActions, text),
      },
      sentBy: { press: null },
    }
  }
  if (stored.get(text)?.count === count) stored.set(text, { count, deliveryId: match.deliveryId })
  const lastActions = tracked
    .slice(index + 1)
    .filter(x => x.text === text && x.row !== null)
    .reduce(
      (actions, laterSend) => withUnconfirmed(actions, text, laterSend.pressedAt ?? undefined, laterSend.deliveryId),
      match.row === null
        ? s.lastActions
        : withArrival(s.lastActions, text, match.pressedAt ?? undefined, match.deliveryId),
    )

  return {
    state: { ...s, sent: s.sent.filter(x => x !== match), lastActions },
    sentBy: { press: match.press, deliveryId: match.deliveryId },
  }
}

/**
 * Settles a message another plugin rewrote whose row Claude Code stored before `$.prompt.submit` returned. The row
 * confirms the press only when no other record or untracked send shares the new text and the row matched no record.
 * Returns how the send went, or null when the row is not stored yet and the shared code settles it.
 */
export function settleRewrite(
  s: Session,
  deliveryId: string,
  text: string,
  entered: string,
  since: number,
): { state: Session; outcome: SendOutcome } | null {
  const row = storedSince(entered, since)
  if (!row) return null
  const record = s.sent.find(x => x.deliveryId === deliveryId)
  const moved = sendsWithId(s.lastActions, deliveryId).reduce(
    (actions, { row: id, at }) => withRewrite(actions, [id], at, text, entered, deliveryId),
    s.lastActions,
  )
  const isConfirmed = !s.sent.some(x => x.deliveryId !== deliveryId && x.text === entered) && row.deliveryId === null
  if (isConfirmed)
    return {
      state: {
        ...s,
        sent: s.sent.filter(x => x.deliveryId !== deliveryId),
        lastActions: withArrival(moved, entered, undefined, deliveryId),
        turn: { ...s.turn, press: s.turn.press ?? record?.press ?? null },
      },
      outcome: { state: 'accepted', queuedId: null },
    }

  return {
    state: {
      ...s,
      sent: s.sent.map(x => (x.deliveryId === deliveryId ? { ...x, text: entered } : x)),
      lastActions: withUnconfirmed(moved, entered, undefined, deliveryId),
    },
    outcome: { state: 'unconfirmed', reason: 'Another plugin changed the message' },
  }
}
