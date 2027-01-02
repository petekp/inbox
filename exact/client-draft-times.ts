import type { Storage, Result } from './app.contract.d.ts'

type Draft = Result<'loadReplies'>['drafts'][number]
/** A draft as the device keeps it, with when its words last changed. One saved by an earlier version has no time. */
export type SavedDraft = Draft & { changedAt?: number }
/** `savedAt` has each time under which the page knew the draft, and `isRemoved` tells that nobody typed here since the page took it off the device. */
type KnownWords = {
  text: string
  revision: number
  changedAt: number
  savedAt: ReadonlySet<number>
  isRemoved: boolean
}

/** The words of each draft as this page last read or changed them. Another tab on the same device has its own. */
const knownDrafts = new WeakMap<Storage, Map<string, KnownWords>>()

function knownFor(storage: Storage): Map<string, KnownWords> {
  const known = knownDrafts.get(storage) ?? new Map<string, KnownWords>()
  knownDrafts.set(storage, known)

  return known
}

const NO_WORDS: KnownWords = { text: '', revision: 0, changedAt: 0, savedAt: new Set(), isRemoved: false }

const noted = (before: KnownWords, { text, revision }: Draft, changedAt: number): KnownWords => ({
  ...{ text, revision, changedAt, isRemoved: before.isRemoved && changedAt === before.changedAt },
  savedAt: new Set([...before.savedAt, changedAt]),
})

/**
 * Notes the drafts that the page read from the device: as they were in the file, then as the page shows them. The page
 * takes them from its first read only. It reads the file again each time another tab saves, and those words are not its own.
 */
export function noteReadDrafts(storage: Storage, saved: SavedDraft[], shown: Draft[]): void {
  if (knownDrafts.has(storage)) return
  const known = knownFor(storage)
  const times = new Map(saved.map(d => [d.id, d.changedAt ?? 0]))
  for (const d of [...saved, ...shown]) known.set(d.id, noted(known.get(d.id) ?? NO_WORDS, d, times.get(d.id) ?? 0))
}

/**
 * Notes the drafts that the page is about to save over those `saved` on the device, so a save tried again later keeps the
 * time of its words. A field that opens, with words or without, and words put back after a failed send are not typed: those
 * keep the draft's revision or are the words that the field opens with. New words are later than those before them on the
 * device, whatever the clock of each tab says.
 */
export function noteChangedDrafts(storage: Storage, drafts: Draft[], saved: SavedDraft[], now: number): void {
  const known = knownFor(storage)
  const savedAt = new Map(saved.map(d => [d.id, d.changedAt ?? 0]))
  for (const d of drafts) {
    const before = known.get(d.id) ?? NO_WORDS
    const isOpened = d.text !== '' && d.text === d.start
    const isTyped = d.text !== before.text && d.revision !== before.revision && !isOpened
    const changedAt = isTyped ? Math.max(now, before.changedAt + 1, (savedAt.get(d.id) ?? 0) + 1) : before.changedAt
    known.set(d.id, noted(before, d, changedAt))
  }
  const own = new Set(drafts.map(d => d.id))
  for (const [id, before] of known) if (!own.has(id)) known.set(id, { ...before, text: '', revision: 0 })
}

/**
 * Notes that the drafts the page no longer has left the device with its save. Another tab can still write its old copy
 * back, under a time that this page knows. Any other time is that of words typed there since.
 */
export function noteRemovedDrafts(storage: Storage, drafts: Draft[]): void {
  const known = knownFor(storage)
  const own = new Set(drafts.map(d => d.id))
  for (const [id, before] of known) if (!own.has(id)) known.set(id, { ...before, isRemoved: true })
}

/**
 * The drafts to save: `drafts` of this page over those `saved` on the device, except where another tab changed the words
 * later. A saved draft that this page no longer has was sent or discarded here, unless the other tab changed it since.
 */
export function withNewerWords(storage: Storage, drafts: Draft[], saved: SavedDraft[]): SavedDraft[] {
  const known = knownFor(storage)
  const isNewer = ({ id, changedAt = 0 }: SavedDraft) => {
    const own = known.get(id)
    const isTypedSinceRemoved = own?.isRemoved === true && !own.savedAt.has(changedAt)

    return own === undefined || changedAt > own.changedAt || isTypedSinceRemoved
  }
  const newer = new Map(saved.filter(isNewer).map(d => [d.id, d]))
  const own = new Set(drafts.map(d => d.id))

  return [
    ...drafts.map(d => newer.get(d.id) ?? { ...d, changedAt: known.get(d.id)?.changedAt ?? 0 }),
    ...[...newer.values()].filter(d => !own.has(d.id)),
  ]
}
