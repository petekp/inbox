import type { Storage, Result } from './app.contract.d.ts'

type Draft = Result<'loadReplies'>['drafts'][number]
/** A draft as the device keeps it, with when its words last changed. One saved by an earlier version has no time. */
export type SavedDraft = Draft & { changedAt?: number }
type KnownWords = { text: string; revision: number; changedAt: number }

/** The words of each draft as this page last read or changed them. Another tab on the same device has its own. */
const knownDrafts = new WeakMap<Storage, Map<string, KnownWords>>()

function knownFor(storage: Storage): Map<string, KnownWords> {
  const known = knownDrafts.get(storage) ?? new Map<string, KnownWords>()
  knownDrafts.set(storage, known)

  return known
}

const NO_WORDS: KnownWords = { text: '', revision: 0, changedAt: 0 }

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

/**
 * Notes the drafts that the page is about to save over those `saved` on the device, so a save tried again later keeps the
 * time of its words. Only typing raises a draft's revision: a field that opens, or words put back after a failed send,
 * change none. New words are later than those before them on the device, whatever the clock of each tab says.
 */
export function noteChangedDrafts(storage: Storage, drafts: Draft[], saved: SavedDraft[], now: number): void {
  const known = knownFor(storage)
  const savedAt = new Map(saved.map(d => [d.id, d.changedAt ?? 0]))
  for (const { id, text, revision } of drafts) {
    const before = known.get(id) ?? NO_WORDS
    const isTyped = text !== before.text && revision !== before.revision
    const changedAt = isTyped ? Math.max(now, before.changedAt + 1, (savedAt.get(id) ?? 0) + 1) : before.changedAt
    known.set(id, { text, revision, changedAt })
  }
  const own = new Set(drafts.map(d => d.id))
  for (const [id, { changedAt }] of known) if (!own.has(id)) known.set(id, { ...NO_WORDS, changedAt })
}

/** Forgets the drafts that left the device with this page's save, so words that another tab then types there are new. */
export function forgetRemovedDrafts(storage: Storage, drafts: Draft[]): void {
  const known = knownFor(storage)
  const own = new Set(drafts.map(d => d.id))
  for (const id of [...known.keys()]) if (!own.has(id)) known.delete(id)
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
