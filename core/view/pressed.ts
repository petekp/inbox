import type { Closed, LastAction, Ledger, LocalResult, Press } from '../../types'
import { stepEffects, stepsOf } from '../domain/help-steps'
import type { SessionPrs } from '../domain/help-steps'
import { closeFinding, closeItem, reopenFinding, reopenItem } from '../domain/ledger-close'
import { actionId, pressText } from '../domain/press-labels'
import { messages } from '../domain/press-messages'
import type { AnswerMessage, PressTexts } from '../domain/press-messages'
import type { Effect, PressResult } from './press-reducer'
import type { RowPress } from '../domain/presses'
import { goalPressed } from '../domain/goal-press'
import { previewEffects } from '../domain/option-previews'
import { GOAL_KEYS_ID } from './status-keys'

export function offersUndo(c: Pick<Closed, 'how'>): boolean {
  return c.how === 'done' || c.how === 'dismissed'
}

export function isUndoable(c: Pick<Closed, 'how' | 'isSentToAgent'>): boolean {
  return offersUndo(c) && !c.isSentToAgent
}

export function pendingResult(effects: Effect[], at: number, pressId?: string): LocalResult {
  return {
    state: 'pending',
    parts: effects.flatMap(e =>
      e.kind === 'send'
        ? []
        : [{ kind: e.kind, name: e.name, isCommand: e.kind === 'copy' && e.isCommand, error: null }],
    ),
    at,
    ...(pressId ? { pressId } : {}),
  }
}

export function localLast(
  last: LastAction | undefined,
  pressed: Pick<LastAction, 'action' | 'text'>,
  pending: LocalResult,
): LastAction {
  const result = { ...pending, action: pressed.action }

  return last && last.kind !== 'local'
    ? { ...last, result }
    : { kind: 'local', ...pressed, at: result.at, result, ...keptExplanation(last) }
}

/** The row's explanation, kept on a later press so Show explanation stays while that press is out. */
function keptExplanation(previous: LastAction | undefined): Pick<LastAction, 'explanation'> {
  const replyId = previous?.explanation?.replyId

  return replyId ? { explanation: { replyId } } : {}
}

export function retryOf(id: string, last: LastAction): RowPress | null {
  if (!/^[if]\d+$/.test(id)) return null
  const step = /^step-(\d+)$/.exec(last.action)
  if (step) return { action: 'step', id, step: Number(step[1]), label: last.text }
  switch (last.action) {
    case 'previews':
      return { action: 'previews', id }
    case 'answer':
      return { action: 'answer', id, option: last.text }
    case 'explain':
    case 'compare':
    case 'address':
    case 'issue':
    case 'discuss':
      return { action: last.action, id }
    default:
      return null
  }
}

export function withLasts(
  lastActions: Record<string, LastAction>,
  lasts: Record<string, LastAction>,
  drop: string[],
  pressOrder?: number,
): Record<string, LastAction> {
  const merged = { ...lastActions }
  for (const [id, last] of Object.entries(lasts)) {
    const current = merged[id]
    if (pressOrder !== undefined && current?.pressOrder !== undefined && current.pressOrder > pressOrder) continue
    merged[id] = last
  }
  for (const id of drop) {
    const current = merged[id]
    if (pressOrder !== undefined && current?.pressOrder !== undefined && current.pressOrder > pressOrder) continue
    delete merged[id]
  }
  return merged
}

/** Whether `last` pressed this action and did not fail, so a press of it now repeats it. */
export function isRepeatOf(last: LastAction | undefined, action: string): boolean {
  return last?.action === action && last.kind !== 'local' && last.delivery?.state !== 'failed'
}

/** `previous` is the row's last press before this one. */
export function recordPress(
  kind: LastAction['kind'],
  action: string,
  text: string,
  ctx: { now: number; turnsStarted: number },
  previous?: LastAction,
): LastAction {
  return {
    kind,
    action,
    text,
    at: ctx.now,
    turnsStarted: ctx.turnsStarted,
    ...(isRepeatOf(previous, action) ? { isRepeat: true as const } : {}),
    ...keptExplanation(previous),
  }
}

/** `holdMs` is how long an answer or a Fix waits before it sends, so Undo can take it back: the settle window. */
export type PressContext = PressTexts & {
  now: number
  turnsStarted: number
  sessionPrs: SessionPrs
  holdMs: number
  localPressId?: string
}

/** `last` with its message held until Undo ends. Nothing leaves until the host releases it. */
function held(
  last: LastAction,
  message: string,
  by: Press | null,
  ctx: Pick<PressContext, 'now' | 'holdMs'>,
): LastAction {
  return { ...last, delivery: { state: 'held', message, until: ctx.now + ctx.holdMs, by } }
}

/** How the question that asked for a finding closes when the person presses the finding's Fix. */
const fixSentOutcome = (findingId: string) => `fix sent for ${findingId}`

export function isHeldSend(last: LastAction | undefined): boolean {
  return last?.delivery?.state === 'held'
}

const SAVES_LAST_ACTION: ReadonlySet<RowPress['action']> = new Set([
  'answer',
  'type',
  'explain',
  'compare',
  'discuss',
  'address',
  'issue',
])

/**
 * Whether `pressed` applies `p` by saving its row a last action named for `p` at the press's time: a press that sends
 * the agent a message or holds one. A press on the goal saves none.
 */
export const savesLastAction = (p: RowPress): boolean => p.id !== GOAL_KEYS_ID && SAVES_LAST_ACTION.has(p.action)

export function pressed(ledger: Ledger, last: LastAction | undefined, p: RowPress, ctx: PressContext): PressResult {
  const stale = { stale: true as const }
  const answerMessage = ctx.answerMessage ?? messages.answer
  const record = (kind: LastAction['kind']): LastAction => ({
    ...recordPress(kind, actionId(p), pressText(p), ctx, last),
    ...(p.action === 'type' ? { reply: p.text.trim() } : {}),
  })
  const unchanged = { ledger, last: null, effects: [] }
  if (p.id === GOAL_KEYS_ID) return goalPressed(ledger, p, record, ctx.now)

  if (p.action === 'undo') {
    const isOpenFinding = ledger.findings.some(f => f.id === p.id)
    if (isOpenFinding && last?.action === 'address' && isHeldSend(last)) {
      const asker = ledger.closed.findLast(c => c.outcome === fixSentOutcome(p.id) && c.at === last.at)

      if (!asker) return { ...unchanged, dropLast: true }

      return { ...unchanged, ledger: reopenItem(ledger, asker.id), reopenedId: asker.id, dropLast: true }
    }
    if (isOpenFinding && last?.action === 'address' && !last.isKept)
      return { ...unchanged, last: { ...last, isKept: true } }
    if (ledger.items.some(i => i.id === p.id) || isOpenFinding) return stale
    const closed = ledger.closed.findLast(c => c.id === p.id)
    const isHeldAnswer = closed?.how === 'answered' && isHeldSend(last) && last?.at === closed.at
    if (closed?.item && isHeldAnswer)
      return { ...unchanged, ledger: reopenItem(ledger, p.id), reopenedId: p.id, dropLast: true }
    if (closed?.item && isUndoable(closed)) return { ...unchanged, ledger: reopenItem(ledger, p.id), reopenedId: p.id }
    const closedFinding = ledger.closedFindings.findLast(f => f.id === p.id)
    if (closedFinding && isUndoable(closedFinding))
      return { ...unchanged, ledger: reopenFinding(ledger, p.id), reopenedId: p.id }
    return stale
  }

  if (p.action === 'show-explanation') {
    const replyId = last?.explanation?.replyId
    if (!replyId) return stale
    const effects: Effect[] = [{ kind: 'scroll', requestId: replyId, name: 'the explanation' }]
    const pressedAs = { action: actionId(p), text: pressText(p) }

    return { ledger, last: localLast(last, pressedAs, pendingResult(effects, ctx.now, ctx.localPressId)), effects }
  }

  const finding = ledger.findings.find(f => f.id === p.id)
  if (finding) {
    const sendFinding = (kind: 'talk' | 'handoff', text: string) => ({
      ledger,
      last: record(kind),
      effects: [{ kind: 'send' as const, text, by: null }],
    })
    switch (p.action) {
      case 'address': {
        const text = messages.finding(finding, 'address')
        const sent = { ledger, last: held(record('handoff'), text, null, ctx), effects: [] }
        const asker = ledger.items.find(i => i.id === finding.askedAs)

        return asker
          ? {
              ...sent,
              ledger: closeItem(ledger, asker.id, { how: 'update', outcome: fixSentOutcome(finding.id) }, ctx.now),
            }
          : sent
      }
      case 'issue':
        return sendFinding('handoff', messages.finding(finding, 'issue'))
      case 'explain':
        return sendFinding('talk', messages.finding(finding, 'explain'))
      case 'discuss':
        return sendFinding('talk', messages.finding(finding, 'discuss'))
      case 'type': {
        const words = p.text.trim()
        return words ? sendFinding('handoff', messages.finding(finding, 'typed', words)) : unchanged
      }
      case 'dismiss':
        return {
          ledger: closeFinding(ledger, p.id, { how: 'dismissed', outcome: 'dismissed' }, ctx.now),
          last: null,
          effects: [],
        }
      default:
        return stale
    }
  }

  const item = ledger.items.find(i => i.id === p.id)
  if (!item) return p.action === 'type' ? replyToClosed(ledger, p, record('handoff'), answerMessage) : stale
  const answered = (answer: string): PressResult => ({
    ledger: closeItem(ledger, item.id, { how: 'answered', outcome: answer }, ctx.now),
    last: held(record('mark'), answerMessage(item, answer), { id: item.id, action: 'answer' }, ctx),
    effects: [],
  })
  switch (p.action) {
    case 'answer':
      return item.options.includes(p.option) ? answered(p.option) : stale
    case 'type': {
      const words = p.text.trim()
      if (!words) return unchanged
      const text = item.kind === 'question' ? answerMessage(item, words) : messages.taskReply(item, words)
      return { ledger, last: record('handoff'), effects: [{ kind: 'send', text, by: null }] }
    }
    case 'explain':
      return {
        ledger,
        last: record('talk'),
        effects: [{ kind: 'send', text: messages.explain(item), by: { id: item.id, action: 'explain' } }],
      }
    case 'compare':
      return {
        ledger,
        last: record('talk'),
        effects: [{ kind: 'send', text: messages.compare(item, ctx), by: { id: item.id, action: 'compare' } }],
      }
    case 'done':
      return { ledger: closeItem(ledger, item.id, { how: 'done', outcome: 'done' }, ctx.now), last: null, effects: [] }
    case 'dismiss':
      return {
        ledger: closeItem(ledger, item.id, { how: 'dismissed', outcome: 'dismissed' }, ctx.now),
        last: null,
        effects: [],
      }
    case 'step': {
      const step = stepsOf(item, ctx.sessionPrs)[p.step]
      if (!step || step.label !== p.label) return stale
      const effects = stepEffects(item, step)
      if (effects.some(e => e.kind === 'send')) return { ledger, last: record('handoff'), effects }
      return {
        ledger,
        last: localLast(
          last,
          { action: actionId(p), text: pressText(p) },
          pendingResult(effects, ctx.now, ctx.localPressId),
        ),
        effects,
      }
    }
    case 'previews': {
      const effects = previewEffects(item)
      if (effects.length === 0) return stale
      const pending = pendingResult(effects, ctx.now, ctx.localPressId)

      return { ledger, last: localLast(last, { action: actionId(p), text: pressText(p) }, pending), effects }
    }
    default:
      return stale
  }
}

/** Only a held row's field sends a typed reply to a closed row. The ledger stays as it is. */
function replyToClosed(
  ledger: Ledger,
  p: Extract<RowPress, { action: 'type' }>,
  last: LastAction,
  answerMessage: AnswerMessage,
): PressResult {
  const words = p.text.trim()
  const closed = ledger.closed.findLast(c => c.id === p.id)?.item
  const record = ledger.closedFindings.findLast(f => f.id === p.id)
  const text = closed
    ? closed.kind === 'question'
      ? answerMessage(closed, words)
      : messages.taskReply(closed, words)
    : record
      ? messages.finding(record, 'typed', words)
      : null
  if (text === null) return { stale: true }
  if (!words) return { ledger, last: null, effects: [] }

  return { ledger, last, effects: [{ kind: 'send', text, by: null }] }
}
