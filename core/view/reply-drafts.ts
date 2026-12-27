import type { Draft, LastAction, SentReply, UiState } from '../../types'
import { hasWords } from './timing'
import { replyFate } from './ui-controller-reply'
import { replyDeliveryId } from './ui-controller-sent-reply'

type ReplyDraft = Draft & { submittedAfter?: number | null; deliveryId?: string }
export type ReplyDrafts = Record<string, ReplyDraft>
export type ReplyEdit = { row: string; before: ReplyDraft | null; after: ReplyDraft | null }

export type DraftSave = { saved: true } | { saved: false; current: ReplyDraft | null }

const isReplyRow = (row: string) => /^[if]\d+$/.test(row)

function draftOf(value: unknown): ReplyDraft | null {
  if (typeof value !== 'object' || value === null) return null
  const { text, since, submittedAfter, deliveryId } = value as Partial<ReplyDraft>
  if (typeof text !== 'string' || !text.trim() || typeof since !== 'number' || !Number.isFinite(since) || since < 0)
    return null
  if (submittedAfter === undefined) return { text, since }
  if (submittedAfter !== null && !Number.isFinite(submittedAfter)) return null
  return { text, since, submittedAfter, ...(typeof deliveryId === 'string' ? { deliveryId } : {}) }
}

export function readReplyDrafts(value: unknown): ReplyDrafts {
  const drafts: ReplyDrafts = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return drafts
  for (const [row, raw] of Object.entries(value)) {
    const draft = draftOf(raw)
    if (draft && isReplyRow(row)) drafts[row] = draft
  }
  return drafts
}

export function readReplyEdit(value: unknown): ReplyEdit | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Partial<ReplyEdit>
  if (typeof raw.row !== 'string' || !isReplyRow(raw.row)) return null
  const before = draftOf(raw.before)
  const after = draftOf(raw.after)
  if ((!before && raw.before !== null) || (!after && raw.after !== null)) return null
  return { row: raw.row, before, after }
}

function savedReply(ui: UiState, row: string): ReplyDraft | null {
  const draft = ui.drafts[row]
  const sent = ui.sentReplies[row]
  const written = draft && hasWords(draft) ? draft : null
  if (!sent) return written
  if (written && (sent.isDraftCleared || sent.text !== written.text.trim())) return written
  if (!written && !sent.isDraftCleared) return null
  const since = written?.since ?? sent.draftSince
  if (since === undefined) return null
  return {
    text: written?.text ?? sent.text,
    since,
    submittedAfter: sent.atBefore,
    ...(sent.deliveryId ? { deliveryId: sent.deliveryId } : {}),
  }
}

export const sameDraft = (a: ReplyDraft | null, b: ReplyDraft | null) =>
  a?.text === b?.text &&
  a?.since === b?.since &&
  a?.submittedAfter === b?.submittedAfter &&
  a?.deliveryId === b?.deliveryId

export function replyEdits(previous: UiState, current: UiState): ReplyEdit[] {
  if (previous.drafts === current.drafts && previous.sentReplies === current.sentReplies) return []
  const rows = new Set([
    ...Object.keys(previous.drafts),
    ...Object.keys(current.drafts),
    ...Object.keys(previous.sentReplies),
    ...Object.keys(current.sentReplies),
  ])
  const edits: ReplyEdit[] = []
  for (const row of rows) {
    if (!isReplyRow(row)) continue
    const before = savedReply(previous, row)
    const after = savedReply(current, row)
    if (!sameDraft(before, after)) edits.push({ row, before, after })
  }
  return edits
}

export function applyReplyEdit(drafts: ReplyDrafts, { row, before, after }: ReplyEdit): ReplyDrafts {
  const current = drafts[row] ?? null
  if (sameDraft(current, after) || !sameDraft(current, before)) return drafts
  const next = { ...drafts }
  if (after) next[row] = after
  else delete next[row]
  return next
}

export function withReplyDrafts(
  ui: UiState,
  saved: ReplyDrafts,
  lastActions: Record<string, LastAction> = {},
): UiState {
  let next = ui
  for (const [row, draft] of Object.entries(saved)) {
    if (ui.drafts[row] || ui.sentReplies[row] || ui.discarded[row] !== undefined) continue
    if (next === ui) next = { ...ui, drafts: { ...ui.drafts }, sentReplies: { ...ui.sentReplies } }
    if (draft.submittedAfter !== undefined) {
      const last = lastActions[row]
      const sent: SentReply = {
        pressId: 0,
        text: draft.text.trim(),
        draftSince: draft.since,
        atBefore: draft.submittedAfter,
        isConfirmed: false,
        deliveryId: draft.deliveryId,
      }
      const fate = replyFate(sent, last, false)
      if (fate === 'release') continue
      if (fate === 'wait' || fate === 'unconfirmed') {
        const queued = fate === 'wait' && last?.delivery?.state === 'queued'
        next.sentReplies[row] = {
          ...sent,
          isConfirmed: true,
          deliveryId: replyDeliveryId(sent, last),
          ...(queued ? { isDraftCleared: true } : {}),
        }
        if (queued) continue
      }
    }
    next.drafts[row] = { text: draft.text, since: draft.since }
  }
  return next
}

export function draftSave(drafts: ReplyDrafts, edit: ReplyEdit): DraftSave {
  const current = drafts[edit.row] ?? null
  return sameDraft(current, edit.after) ? { saved: true } : { saved: false, current }
}

export function draftChanges() {
  const conflicts = new Map<string, ReplyDraft | null>()
  return {
    prepare(edit: ReplyEdit): ReplyEdit {
      const before = conflicts.get(edit.row)
      const userChangedText =
        edit.after && edit.after.submittedAfter === undefined && edit.after.text !== edit.before?.text
      if (before === undefined || !userChangedText) return edit
      conflicts.delete(edit.row)
      return { ...edit, before }
    },
    received(row: string, result: DraftSave) {
      if (result.saved) conflicts.delete(row)
      else conflicts.set(row, result.current)
    },
  }
}
