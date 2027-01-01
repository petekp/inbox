import type { Storage, Result } from './app.contract.d.ts'

type Draft = Result<'loadReplies'>['drafts'][number]
/** A draft as the device keeps it, with when its words last changed. One saved by an earlier version has no time. */
export type SavedDraft = Draft & { changedAt?: number }
type KnownDraft = Pick<Draft, 'text' | 'revision'> & { changedAt: number }

/** The drafts as this page last read or changed them. Another tab on the same device has its own. */
const knownDrafts = new WeakMap<Storage, Map<string, KnownDraft>>()

function knownFor(storage: Storage): Map<string, KnownDraft> {
  const known = knownDrafts.get(storage) ?? new Map<string, KnownDraft>()
  knownDrafts.set(storage, known)

  return known
}

/** When the words of `draft` changed in this page. A field that the page opens blank changes no words. */
function changeTime(known: KnownDraft | undefined, draft: Draft, now: number): number {
  if (known) return known.text === draft.text && known.revision === draft.revision ? known.changedAt : now

  return draft.text.trim() === '' ? 0 : now
}

/**
 * Notes the drafts that the page read from the device: as they were in the file, then as the page shows them. The page
 * takes them from its first read only. It reads the file again each time another tab saves, and those words are not its own.
 */
export function noteReadDrafts(storage: Storage, saved: SavedDraft[], shown: Draft[]): void {
  if (knownDrafts.has(storage)) return
  const known = knownFor(storage)
  const times = new Map(saved.map(d => [d.id, d.changedAt ?? 0]))
  for (const { id, text, revision } of [...saved, ...shown])
    known.set(id, { text, revision, changedAt: times.get(id) ?? 0 })
}

/** Notes the drafts that the page is about to save, so a save tried again later keeps the time of its words. */
export function noteChangedDrafts(storage: Storage, drafts: Draft[], now: number): void {
  const known = knownFor(storage)
  for (const draft of drafts) {
    const { id, text, revision } = draft
    known.set(id, { text, revision, changedAt: changeTime(known.get(id), draft, now) })
  }
}

/**
 * The drafts to save: `drafts` of this page over those `saved` on the device, except where another tab changed the words
 * later. A saved draft that this page no longer has was sent or discarded here, unless the other tab changed it since.
 */
export function withNewerWords(storage: Storage, drafts: Draft[], saved: SavedDraft[]): SavedDraft[] {
  const known = knownFor(storage)
  const isNewer = ({ id, changedAt = 0 }: SavedDraft) => changedAt > (known.get(id)?.changedAt ?? -1)
  const newer = new Map(saved.filter(isNewer).map(d => [d.id, d]))
  const own = new Set(drafts.map(d => d.id))

  return [
    ...drafts.map(d => newer.get(d.id) ?? { ...d, changedAt: known.get(d.id)?.changedAt ?? 0 }),
    ...[...newer.values()].filter(d => !own.has(d.id)),
  ]
}
