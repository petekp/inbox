import type { Closed, LastAction, Ledger, LocalResult, Press } from '../../types'
import { stepEffects, stepsOf } from '../domain/help-steps'
import type { SessionPrs } from '../domain/help-steps'
import { reviewAskedAt } from '../domain/last-actions'
import { isFailedPress, keptOn, lastOfKept, messagePressOf, pressesToKeep } from '../domain/kept-presses'
import { askedOf } from '../domain/responses'
import { closeFinding, closeItem, reopenFinding, reopenItem } from '../domain/ledger-close'
import { questionNumbers } from '../domain/question-numbers'
import { actionId, pressText } from '../domain/press-labels'
import { messages } from '../domain/press-messages'
import type { AnswerMessage, PressTexts } from '../domain/press-messages'
import type { Effect, PressResult } from './press-reducer'
import { isReplyAction } from '../domain/presses'
import type { RowPress } from '../domain/presses'
import { withAnswersTakenBack } from '../domain/point-answers'
import { commentsCarried, sendsToKeep } from '../domain/point-sends'
import { closedOnceAllOk, pointsSent } from './pressed-points'
import { choiceOf, isChoiceId } from '../domain/choices'
import { goalPressed, goalStartPressed, isGoalStartPress, offersGoalStartPress } from '../domain/goal-press'
import { previewEffects } from '../domain/option-previews'
import { openPointEffects } from '../domain/point-opens'
import { GOAL_KEYS_ID } from './status-keys'
import { GOAL_RESULT_ID } from '../domain/goal-result'
import { resultPressEffect } from './goal-result-press'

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
        : [
            {
              kind: e.kind === 'copy-file' ? 'copy' : e.kind,
              name: e.name,
              isCommand: e.kind === 'copy' && e.isCommand,
              error: null,
            },
          ],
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
  const press = { kind: 'local' as const, ...pressed }
  if (last === undefined || last.kind === 'local') return { ...press, at: result.at, result, ...keptFrom(last, press) }
  const { earlierPresses: _earlier, ...message } = last
  const others = pressesToKeep(last, press).filter(p => p.kind === 'local' || p.action !== last.action)

  return { ...message, result, ...keptOn(others) }
}

/**
 * What a later press keeps of the row's last one: its explanation, so Show explanation stays while that press is out,
 * when the person last asked again for a review, so no other press on the PR lets them ask twice in a day, the
 * sends of answers to points that `sendsToKeep` gives, with what the question asked then, and the row's other presses.
 */
function keptFrom(
  previous: LastAction | undefined,
  press: Pick<LastAction, 'kind' | 'action'>,
  sending: readonly string[] = [],
): Pick<LastAction, 'explanation' | 'reviewAskedAt' | 'earlierSends' | 'asked' | 'earlierPresses'> {
  const explanation = explanationKept(previous?.explanation, press)
  const askedAt = reviewAskedAt(previous)
  const earlierSends = sendsToKeep(previous, sending)

  return {
    ...(explanation ? { explanation } : {}),
    ...(askedAt === null ? {} : { reviewAskedAt: askedAt }),
    ...(earlierSends.length > 0 ? { earlierSends, ...askedIn(previous) } : {}),
    ...keptOn(pressesToKeep(previous, press)),
  }
}

/** The row's explanation after `press`. A new Explain keeps only the reply it can scroll to until its own comes. */
function explanationKept(
  explanation: LastAction['explanation'],
  press: Pick<LastAction, 'action'>,
): LastAction['explanation'] {
  if (press.action !== 'explain') return explanation

  return explanation?.replyId ? { replyId: explanation.replyId } : undefined
}

const askedIn = (last: LastAction | undefined): Pick<LastAction, 'asked'> =>
  last?.asked === undefined ? {} : { asked: last.asked }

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

/** Whether the row's latest message for `action` did not fail, so a press of it now repeats it. */
function isRepeatOf(last: LastAction | undefined, action: string): boolean {
  const press = messagePressOf(last, action)

  return press !== undefined && !isFailedPress(press)
}

/** `previous` is the row's last press before this one. */
export function recordPress(
  kind: LastAction['kind'],
  action: string,
  text: string,
  ctx: Pick<PressContext, 'now' | 'turnsStarted' | 'sending'>,
  previous?: LastAction,
): LastAction {
  const priorReply =
    isReplyAction(previous?.action) && previous?.delivery?.state === 'unconfirmed' && previous.delivery.id
      ? { id: previous.delivery.id, arrived: false }
      : previous?.priorReply

  return {
    kind,
    action,
    text,
    at: ctx.now,
    ...(!isReplyAction(action) && priorReply && { priorReply }),
    turnsStarted: ctx.turnsStarted,
    ...(isRepeatOf(previous, action) ? { isRepeat: true as const } : {}),
    ...keptFrom(previous, { kind, action }, ctx.sending),
  }
}

/**
 * `holdMs` is how long a message that hands work off waits before it sends, so Cancel can take it back: the settle
 * window. `sending` are the deliveries under way.
 */
export type PressContext = PressTexts & {
  now: number
  turnsStarted: number
  sessionPrs: SessionPrs
  holdMs: number
  localPressId?: string
  sending?: readonly string[]
}

/** Whether a row whose last press is `last` shows that press's age, as `rowAgeAt` gives it. */
const setsAge = (last: LastAction): boolean => last.kind !== 'local' && last.delivery?.state !== 'failed'

/** Whether `last` can wait in a held press for Cancel to put it back. `withDeliveries` keeps its delivery current there. */
function canComeBack(last: LastAction): boolean {
  return last.kind !== 'local' && !isHeldSend(last) && !last.explanation?.isAwaitingReply
}

/** `last` with its message held until Cancel ends. Nothing leaves until the host releases it. */
export function held(
  last: LastAction,
  message: string,
  by: Press | null,
  ctx: Pick<PressContext, 'now' | 'holdMs'>,
  previous?: LastAction,
): LastAction {
  const kept = previous && canComeBack(previous) ? { previous } : {}

  return { ...last, delivery: { state: 'held', message, until: ctx.now + ctx.holdMs, by, ...kept } }
}

/** Whether `last` is a reply that failed, or that nothing says arrived. */
const isUnsentReply = (last: LastAction | undefined): boolean =>
  isReplyAction(last?.action) && (last?.delivery?.state === 'failed' || last?.delivery?.state === 'unconfirmed')

/**
 * What Cancel leaves as the row's last press: the one before the held press, else the newest it kept, or none. The
 * earlier sends of answers stay on it as the held press has them by now, since their messages can have arrived meanwhile.
 */
function lastBeforeHeld(last: LastAction): { last: LastAction } | { last: null; dropLast: true } {
  const previous = last.delivery?.state === 'held' ? last.delivery.previous : undefined
  const { action, text } = last
  const earlierSends = sendsToKeep(last).filter(s => s.at !== previous?.at)
  const latest = earlierSends.at(-1)
  if (!previous) {
    const kept = lastOfKept(last.earlierPresses)
    if (latest) {
      const sends = { earlierSends, ...askedIn(last) }
      return { last: { ...(kept ?? { kind: 'local', action, text, at: latest.at }), ...sends } }
    }
    return kept ? { last: kept } : { last: null, dropLast: true }
  }
  const { earlierSends: _then, ...rest } = previous

  return { last: { ...rest, ...(latest ? { earlierSends } : {}) } }
}

/** How the question that asked for a finding closes when the person presses the finding's Fix. */
const fixSentOutcome = (findingId: string) => `fix sent for ${findingId}`

export function isHeldSend(last: LastAction | undefined): boolean {
  return last?.delivery?.state === 'held'
}

/** Whether `last` hands work off with a message still held, as Fix, a run step, File issue and a typed reply do. */
export function isHeldHandoff(last: LastAction | undefined): boolean {
  return last?.kind === 'handoff' && isHeldSend(last)
}

const SAVES_LAST_ACTION: ReadonlySet<RowPress['action']> = new Set([
  'answer',
  'answer-points',
  'type',
  'explain',
  'compare',
  'discuss',
  'address',
  'issue',
])

/**
 * Whether `pressed` applies `p` by saving its row a last action named for `p` at the press's time: a press that sends
 * the agent a message or holds one. Of the presses on the goal, only Start this always does.
 */
export const savesLastAction = (p: RowPress): boolean =>
  p.action === 'start-goal' || (p.id !== GOAL_KEYS_ID && SAVES_LAST_ACTION.has(p.action))

/** Whether `p` is Start this or its Undo while the goal still offers it, so it repeats no earlier press. */
export const isGoalStartOffered = (ledger: Ledger, p: RowPress, now: number): boolean =>
  p.id === GOAL_KEYS_ID && isGoalStartPress(p) && offersGoalStartPress(ledger, p, now)

const closedItemOf = (ledger: Ledger, id: string) => ledger.closed.findLast(c => c.id === id)?.item

export function pressed(ledger: Ledger, last: LastAction | undefined, p: RowPress, ctx: PressContext): PressResult {
  const stale = { stale: true as const }
  const answerMessage = ctx.answerMessage ?? messages.answer
  const pressedItem = ledger.items.find(i => i.id === p.id) ?? closedItemOf(ledger, p.id)
  const hasPoints = pressedItem?.points !== undefined
  const entry = pressedItem ?? [...ledger.closedFindings, ...ledger.findings].findLast(f => f.id === p.id)
  const number = questionNumbers(ledger, ledger.turn + 1).get(p.id)
  const record = (kind: LastAction['kind']): LastAction => {
    const recorded = recordPress(kind, actionId(p), pressText(p), ctx, last)
    const replaces = p.action === 'type' && !hasPoints ? commentsCarried(p.text, last, ctx.sending ?? []) : []

    return {
      ...recorded,
      ...(entry ? { asked: askedOf(entry) } : {}),
      ...(last && setsAge(last) ? { priorAgeAt: last.at } : {}),
      ...(p.action === 'type' ? { reply: p.text.trim() } : {}),
      ...(kind === 'handoff' && number ? { number } : {}),
      ...(replaces.length > 0 ? { replaces } : {}),
    }
  }
  const unchanged = { ledger, last: null, effects: [] }
  if (p.id === GOAL_KEYS_ID) {
    const hold = (start: LastAction, message: string) => held(start, message, null, ctx)

    return isGoalStartPress(p)
      ? goalStartPressed(ledger, p, record, ctx.now, last, hold, lastBeforeHeld)
      : goalPressed(ledger, p, record, ctx.now, last)
  }

  const pressedAs = { action: actionId(p), text: pressText(p) }
  const locally = (effects: Effect[]) => ({
    ledger,
    last: localLast(last, pressedAs, pendingResult(effects, ctx.now, ctx.localPressId)),
    effects,
  })
  if (p.id === GOAL_RESULT_ID) {
    const effect = resultPressEffect(ledger.overview, p)
    if (effect === null) return stale

    return effect.kind === 'send' ? { ledger, last: record('talk'), effects: [effect] } : locally([effect])
  }

  if (p.action === 'undo') {
    const isOpenFinding = ledger.findings.some(f => f.id === p.id)
    if (last && isHeldSend(last)) {
      const isClosedByPress = (c: Closed) =>
        c.at === last.at && (c.id === p.id ? c.how === 'answered' : c.outcome === fixSentOutcome(p.id))
      const closedByPress = ledger.closed.findLast(isClosedByPress)
      const reopened = closedByPress ? reopenItem(ledger, closedByPress.id) : ledger

      const before = lastBeforeHeld(last)
      const takenBack = withAnswersTakenBack(reopened, p.id, last.at)
      const lastLeft = before.last ?? undefined
      const left = closedOnceAllOk(takenBack, p.id, lastLeft, ctx.sending ?? [])
      const isReopened = closedByPress !== undefined && left === takenBack

      return {
        ...unchanged,
        ...before,
        ledger: left,
        ...(isReopened ? { reopenedId: closedByPress.id } : {}),
      }
    }
    if (isChoiceId(p.id) && isUnsentReply(last)) return { ...unchanged, last: record('mark') }
    if (ledger.items.some(i => i.id === p.id) || isOpenFinding) return stale
    const closed = ledger.closed.findLast(c => c.id === p.id)
    if (closed?.item && isUndoable(closed)) return { ...unchanged, ledger: reopenItem(ledger, p.id), reopenedId: p.id }
    const closedFinding = ledger.closedFindings.findLast(f => f.id === p.id)
    if (closedFinding && isUndoable(closedFinding))
      return { ...unchanged, ledger: reopenFinding(ledger, p.id), reopenedId: p.id }
    return stale
  }

  if (p.action === 'show-explanation') {
    const replyId = last?.explanation?.replyId
    if (!replyId) return stale

    return locally([{ kind: 'scroll', requestId: replyId, name: 'the explanation' }])
  }

  const handOff = (text: string, by: Press | null = null) => ({
    ledger,
    last: held(record('handoff'), text, by, ctx, last),
    effects: [] as Effect[],
  })
  if (isChoiceId(p.id)) {
    const choice = choiceOf(ledger.overview, p.id)
    if (choice === null || p.action !== 'type') return stale
    const words = p.text.trim()

    return words ? handOff(messages.choice(choice.what, words)) : unchanged
  }
  const finding = ledger.findings.find(f => f.id === p.id)
  if (finding) {
    const askAbout = (action: 'explain' | 'discuss') => ({
      ledger,
      last: record('talk'),
      effects: [{ kind: 'send' as const, text: messages.finding(finding, action), by: null }],
    })
    switch (p.action) {
      case 'address': {
        const sent = handOff(messages.finding(finding, 'address'))
        const asker = ledger.items.find(i => i.id === finding.askedAs)

        return asker
          ? {
              ...sent,
              ledger: closeItem(ledger, asker.id, { how: 'update', outcome: fixSentOutcome(finding.id) }, ctx.now),
            }
          : sent
      }
      case 'issue':
        return handOff(messages.finding(finding, 'issue'))
      case 'explain':
      case 'discuss':
        return askAbout(p.action)
      case 'type': {
        const words = p.text.trim()
        return words ? handOff(messages.finding(finding, 'typed', words)) : unchanged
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
  if (p.action === 'answer-points') {
    const asked = item ?? closedItemOf(ledger, p.id)
    if (!asked?.points) return stale
    const sent = pointsSent(ledger, asked, p.answers, ctx.now, last, ctx.sending ?? [])
    if (sent === null) return unchanged
    const by: Press | null = sent.isSettled ? { id: asked.id, action: 'answer' } : null
    const saved = { ...record(sent.isSettled ? 'mark' : 'handoff'), ...sent.saved }

    return { ledger: sent.ledger, last: held(saved, sent.message, by, ctx, last), effects: [] }
  }
  if (!item) {
    const text = p.action === 'type' ? replyToClosed(ledger, p, answerMessage) : null
    if (p.action !== 'type' || text === null) return stale

    return p.text.trim() ? handOff(text) : unchanged
  }
  const answered = (answer: string): PressResult => ({
    ledger: closeItem(ledger, item.id, { how: 'answered', outcome: answer }, ctx.now),
    last: held(record('mark'), answerMessage(item, answer), { id: item.id, action: 'answer' }, ctx, last),
    effects: [],
  })
  switch (p.action) {
    case 'answer':
      return item.options.includes(p.option) ? answered(p.option) : stale
    case 'type': {
      const words = p.text.trim()
      if (!words) return unchanged
      return handOff(item.kind === 'question' ? answerMessage(item, words) : messages.taskReply(item, words))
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
      const send = effects.find(e => e.kind === 'send')
      if (send) return { ...handOff(send.text, send.by), effects: effects.filter(e => e.kind !== 'send') }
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
    case 'previews':
    case 'open-point': {
      const effects = p.action === 'previews' ? previewEffects(item) : openPointEffects(item, p.name)
      if (effects.length === 0) return stale
      const pending = pendingResult(effects, ctx.now, ctx.localPressId)

      return { ledger, last: localLast(last, { action: actionId(p), text: pressText(p) }, pending), effects }
    }
    default:
      return stale
  }
}

/** The message a reply typed in a held row's field sends about its closed row, or null when no such row is kept. */
function replyToClosed(
  ledger: Ledger,
  p: Extract<RowPress, { action: 'type' }>,
  answerMessage: AnswerMessage,
): string | null {
  const words = p.text.trim()
  const closed = closedItemOf(ledger, p.id)
  const record = ledger.closedFindings.findLast(f => f.id === p.id)
  if (closed) return closed.kind === 'question' ? answerMessage(closed, words) : messages.taskReply(closed, words)

  return record ? messages.finding(record, 'typed', words) : null
}
