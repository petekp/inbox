import type { Draft, LastAction, SavedReply, TypedChanges, TypedWords, UiState } from '../../types'
import { hasTypedWords } from './timing'
import { replyFate } from './ui-controller-reply'

/**
 * How long after an edit a host saves what the person typed, so typing never waits on a save. A crash loses at most
 * this much typing. A host saves at once when the field closes or the session leaves the screen.
 */
export const TYPED_SAVE_MS = 1_000

type LastActions = Record<string, LastAction>

const orNull = (typed: TypedWords): TypedWords | null =>
  Object.keys(typed.drafts).length + Object.keys(typed.sent).length === 0 ? null : typed

const sentTextOf = (typed: TypedWords, row: string): string | undefined =>
  typed.sent[row]?.text ?? typed.drafts[row]?.text.trim()

/**
 * What a session saves of a look's state `ui`, or null when the person typed nothing the agent has yet to receive. It
 * leaves out a sent reply the person has since typed other words over.
 */
export function typedWords(ui: Pick<UiState, 'drafts' | 'sentReplies'>, lastActions: LastActions): TypedWords | null {
  const drafts = Object.fromEntries(Object.entries(ui.drafts).filter(([, d]) => hasTypedWords(d)))
  const sent: Record<string, SavedReply> = {}
  for (const [row, { pressId: _pressId, text, ...reply }] of Object.entries(ui.sentReplies)) {
    if (drafts[row]?.text.trim() === text) sent[row] = reply
    else if (!drafts[row] && reply.isDraftCleared) sent[row] = { ...reply, text }
  }

  return settledTyped({ drafts, sent }, lastActions)
}

/** How row `row`'s sent reply went, as `lastActions` shows it while its press `isOut` or not, or null when it has none. */
export function typedFate(typed: TypedWords | null, row: string, lastActions: LastActions, isOut = false) {
  const reply = typed?.sent[row]
  const text = typed ? sentTextOf(typed, row) : undefined

  return reply && text !== undefined ? replyFate({ ...reply, text, pressId: 0 }, lastActions[row], isOut) : null
}

/** `typed` without the replies `lastActions` shows arrived, or whose row is gone after its reply was confirmed. */
export function settledTyped(typed: TypedWords | null, lastActions: LastActions): TypedWords | null {
  if (typed === null) return null
  const isOver = (row: string) => [null, 'release'].includes(typedFate(typed, row, lastActions))
  const arrived = Object.entries(typed.sent).filter(([row]) => isOver(row))
  if (arrived.length === 0) return orNull(typed)
  const [drafts, sent] = [{ ...typed.drafts }, { ...typed.sent }]
  for (const [row, reply] of arrived) {
    if (reply.text === undefined) delete drafts[row]
    delete sent[row]
  }

  return orNull({ drafts, sent })
}

/** `typed` with each sent reply as a draft, for a session that no longer knows how its replies went. */
export function asDrafts(typed: TypedWords | null | undefined, now: number): TypedWords | null {
  if (!typed) return null
  const sent = Object.entries(typed.sent).flatMap(([row, { text }]) =>
    text === undefined || typed.drafts[row] ? [] : [[row, { text, since: now }] as const],
  )

  return orNull({ drafts: { ...typed.drafts, ...Object.fromEntries(sent) }, sent: {} })
}

/**
 * `ui` with its words as drafts, none of them sent, each under its row's id in `newIds` when it has one there. The rows
 * a look draws are about to change, so no field stays open.
 */
export function withRowsRenamed(ui: UiState, typed: TypedWords | null, newIds: Record<string, string>): UiState {
  const drafts = Object.entries(typed?.drafts ?? {}).map(([row, draft]) => [newIds[row] ?? row, draft] as const)

  return { ...ui, typing: null, drafts: Object.fromEntries(drafts), sentReplies: {}, discarded: {} }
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
    const text = sentTextOf(typed, row)
    if (text !== undefined && !isHeldHere(row)) sentReplies[row] = { ...reply, text, pressId: nextPressId++ }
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
  (d.seed === undefined || typeof d.seed === 'string')

const isSavedReply = (r: unknown): r is SavedReply =>
  isRecord(r) &&
  typeof r.isConfirmed === 'boolean' &&
  (r.atBefore === null || typeof r.atBefore === 'number') &&
  (r.text === undefined || typeof r.text === 'string') &&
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
