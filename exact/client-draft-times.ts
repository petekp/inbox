import type { Storage, Result } from './app.contract.d.ts'

type Draft = Result<'loadReplies'>['drafts'][number]
/** A draft as the device keeps it, with when its words last changed. One saved by an earlier version has no time. */
export type SavedDraft = Draft & { changedAt?: number }
type KnownWords = { text: string; changedAt: number }

/** The words of each draft as this page last read or changed them. Another tab on the same device has its own. */
const knownDrafts = new WeakMap<Storage, Map<string, KnownWords>>()

function knownFor(storage: Storage): Map<string, KnownWords> {
  const known = knownDrafts.get(storage) ?? new Map<string, KnownWords>()
  knownDrafts.set(storage, known)

  return known
}

const NO_WORDS: KnownWords = { text: '', changedAt: 0 }

/** `before` with the words `text`. New words are later than those before them, also when the device's clock went back. */
function changed(before: KnownWords, text: string, now: number): KnownWords {
  return before.text === text ? before : { text, changedAt: Math.max(now, before.changedAt + 1) }
}

/**
 * Notes the drafts that the page read from the device: as they were in the file, then as the page shows them. The page
 * takes them from its first read only. It reads the file again each time another tab saves, and those words are not its own.
 */
export function noteReadDrafts(storage: Storage, saved: SavedDraft[], shown: Draft[]): void {
  if (knownDrafts.has(storage)) return
  const known = knownFor(storage)
  const times = new Map(saved.map(d => [d.id, d.changedAt ?? 0]))
  for (const { id, text } of [...saved, ...shown]) known.set(id, { text, changedAt: times.get(id) ?? 0 })
}

/**
 * Notes the drafts that the page is about to save, so a save tried again later keeps the time of its words. One that was
 * sent or discarded here has no words, so a field opened blank on its row changes none.
 */
export function noteChangedDrafts(storage: Storage, drafts: Draft[], now: number): void {
  const known = knownFor(storage)
  const own = new Set(drafts.map(d => d.id))
  for (const { id, text } of drafts) known.set(id, changed(known.get(id) ?? NO_WORDS, text, now))
  for (const [id, before] of known) if (!own.has(id)) known.set(id, { ...before, text: '' })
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
