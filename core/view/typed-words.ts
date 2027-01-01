import type { Draft, LastAction, SavedReply, TypedChanges, TypedWords, UiState } from '../../types'
import { arePointAnswers } from '../domain/point-answers'
import { holdsPart, holdsSomeSent, withDraft, withoutSent, withPart } from './draft-parts'
import type { SentPart } from './draft-parts'
import { hasTypedWords, hasWords } from './timing'
import { replyFate } from './ui-controller-sent-drafts'

export const TYPED_SAVE_MS = 1_000

type LastActions = Record<string, LastAction>

const orNull = (typed: TypedWords): TypedWords | null =>
  Object.keys(typed.drafts).length + Object.keys(typed.sent).length === 0 ? null : typed

/** What row `row`'s saved reply carried. A typed one whose words are in its draft is saved without them. */
export function sentPartOf(typed: TypedWords, row: string): SentPart | null {
  const reply = typed.sent[row]
  if (reply?.points) return { text: '', points: reply.points }
  const text = reply?.text ?? typed.drafts[row]?.text.trim()

  return reply && text !== undefined ? { text } : null
}

/** Whether what `reply` carried is in its row's draft too. */
const isInDraft = (reply: SavedReply) => (reply.points ? !reply.isDraftCleared : reply.text === undefined)

/**
 * What a session saves of a look's state `ui`, or null when the person typed nothing the agent has yet to receive. It
 * leaves out a sent reply the person has since typed other words over.
 */
export function typedWords(ui: Pick<UiState, 'drafts' | 'sentReplies'>, lastActions: LastActions): TypedWords | null {
  const drafts = Object.fromEntries(Object.entries(ui.drafts).filter(([, d]) => hasTypedWords(d)))
  const sent: Record<string, SavedReply> = {}
  for (const [row, { pressId: _pressId, text, ...reply }] of Object.entries(ui.sentReplies)) {
    const isOver = !reply.points && holdsPart(drafts[row], { text })
    if (!reply.isDraftCleared && holdsSomeSent(drafts[row], { ...reply, text })) sent[row] = reply
    else if (!isOver && reply.isDraftCleared) sent[row] = reply.points ? reply : { ...reply, text }
  }

  return settledTyped({ drafts, sent }, lastActions)
}

/** How row `row`'s sent reply went, as `lastActions` shows it while its press `isOut` or not, or null when it has none. */
export function typedFate(typed: TypedWords | null, row: string, lastActions: LastActions, isOut = false) {
  const reply = typed?.sent[row]
  const part = typed ? sentPartOf(typed, row) : null

  return reply && part ? replyFate({ ...reply, ...part, pressId: 0 }, lastActions[row], isOut) : null
}

/** `typed` without the replies `lastActions` shows arrived, or whose row is gone after its reply was confirmed. */
export function settledTyped(typed: TypedWords | null, lastActions: LastActions): TypedWords | null {
  if (typed === null) return null
  const isOver = (row: string) => [null, 'release'].includes(typedFate(typed, row, lastActions))
  const arrived = Object.entries(typed.sent).filter(([row]) => isOver(row))
  if (arrived.length === 0) return orNull(typed)
  let drafts = typed.drafts
  const sent = { ...typed.sent }
  for (const [row, reply] of arrived) {
    const part = sentPartOf(typed, row)
    const left = part && isInDraft(reply) ? withoutSent(drafts[row], part) : drafts[row]
    drafts = withDraft(drafts, row, left && hasWords(left) ? left : undefined)
    delete sent[row]
  }

  return orNull({ drafts, sent })
}

/** `typed` with each sent reply as a draft, for a session that no longer knows how its replies went. */
export function asDrafts(typed: TypedWords | null | undefined, now: number): TypedWords | null {
  if (!typed) return null
  const sent = Object.entries(typed.sent).flatMap(([row, reply]) => {
    const part = sentPartOf(typed, row)
    const isOver = part !== null && !part.points && holdsPart(typed.drafts[row], part)

    return part === null || isInDraft(reply) || isOver ? [] : [[row, withPart(typed.drafts[row], part, now)] as const]
  })

  return orNull({ drafts: { ...typed.drafts, ...Object.fromEntries(sent) }, sent: {} })
}

export function withRowsRenamed(ui: UiState, typed: TypedWords | null, newIds: Record<string, string>): UiState {
  const rename = <T>(records: Record<string, T>) =>
    Object.fromEntries(Object.entries(records).map(([row, record]) => [newIds[row] ?? row, record]))
  const fresh = { ...ui, typing: null, pointsPage: null, drafts: {}, sentReplies: {}, discarded: {} }

  return typed ? withTypedWords(fresh, { drafts: rename(typed.drafts), sent: rename(typed.sent) }) : fresh
}

/**
 * `ui` with the words a session saved, as a look opens on it after a restart. Words the look already holds for a row
 * stay. It opens no field and sends nothing.
 */
export function withTypedWords(ui: UiState, typed: TypedWords | null | undefined): UiState {
  if (!typed) return ui
  const drafts = { ...ui.drafts }
  const sentReplies = { ...ui.sentReplies }
  let nextPressId = ui.nextPressId
  const isHeldHere = (row: string) => {
    const draft = ui.drafts[row]
    return (draft !== undefined && hasTypedWords(draft)) || ui.sentReplies[row] !== undefined
  }
  for (const [row, draft] of Object.entries(typed.drafts)) if (!isHeldHere(row)) drafts[row] = draft
  for (const [row, reply] of Object.entries(typed.sent)) {
    const part = sentPartOf(typed, row)
    if (part && !isHeldHere(row)) sentReplies[row] = { ...reply, ...part, pressId: nextPressId++ }
  }

  return { ...ui, drafts, sentReplies, nextPressId }
}

export const isSameTyped = (a: TypedWords | null, b: TypedWords | null) => JSON.stringify(a) === JSON.stringify(b)

const rowsOf = (typed: TypedWords | null) => Object.keys({ ...typed?.drafts, ...typed?.sent })

/** The rows whose words differ between what a look last saved and what it holds now, or null when none do. */
export function typedChanges(saved: TypedWords | null, now: TypedWords | null): TypedChanges | null {
  const at = (typed: TypedWords | null, row: string) => ({
    draft: typed?.drafts[row] ?? null,
    sent: typed?.sent[row] ?? null,
  })
  const changed = [...new Set([...rowsOf(saved), ...rowsOf(now)])].filter(
    row => JSON.stringify(at(saved, row)) !== JSON.stringify(at(now, row)),
  )

  return changed.length === 0 ? null : Object.fromEntries(changed.map(row => [row, at(now, row)]))
}

export function withTypedChanges(typed: TypedWords | null, changes: TypedChanges): TypedWords | null {
  const [drafts, sent] = [{ ...typed?.drafts }, { ...typed?.sent }]
  for (const [row, now] of Object.entries(changes)) {
    delete drafts[row]
    delete sent[row]
    if (now.draft) drafts[row] = now.draft
    if (now.sent) sent[row] = now.sent
  }

  return orNull({ drafts, sent })
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const isDraft = (d: unknown): d is Draft =>
  isRecord(d) &&
  typeof d.text === 'string' &&
  typeof d.since === 'number' &&
  (d.seed === undefined || typeof d.seed === 'string') &&
  (d.points === undefined || arePointAnswers(d.points)) &&
  (d.tookBack === undefined || (isRecord(d.tookBack) && Object.values(d.tookBack).every(at => typeof at === 'number')))

const isSavedReply = (r: unknown): r is SavedReply =>
  isRecord(r) &&
  typeof r.isConfirmed === 'boolean' &&
  (r.atBefore === null || typeof r.atBefore === 'number') &&
  (r.text === undefined || typeof r.text === 'string') &&
  (r.points === undefined || arePointAnswers(r.points)) &&
  (r.waitsUntil === undefined || typeof r.waitsUntil === 'number')

/** `rows` as read from JSON, or null when they are not rows' words. */
export function typedRowsOf(rows: unknown): TypedChanges | null {
  if (!isRecord(rows)) return null
  const areWords = Object.values(rows).every(
    r => isRecord(r) && (r.draft === null || isDraft(r.draft)) && (r.sent === null || isSavedReply(r.sent)),
  )

  return areWords ? (rows as TypedChanges) : null
}

/** The changes of a `keep-typed` press, which a page sends its server to save, or null when `press` is another one. */
export const typedPressOf = (press: unknown): TypedChanges | null =>
  isRecord(press) && press.action === 'keep-typed' ? typedRowsOf(press.rows) : null
