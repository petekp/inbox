import type { Session } from '../../types'
import { untriedPrs } from './host-prs'

type TabLinks = Pick<Session, 'ledger' | 'prViews'>

/**
 * Reads the PRs when a saved state shows a PR on the tab that no read has tried, as after a hook linked the PRs a reply
 * or a command names. The hook process starts no read, and in a Herdr app terminal no view may come to ask for one.
 * Each such PR is asked for once, until a save shows its view or its `unread` entry. `asked` notes the PRs a read the
 * server starts itself covers. `heard` reads a session's saved state and reads the PRs for those not asked for yet.
 */
export function linkedPrReads(read: (id: string) => Promise<TabLinks>, fetchPrsNow: (id: string) => void) {
  const askedFor = new Map<string, Set<string>>()
  const reading = new Map<string, Promise<void>>()
  const isHeardAgain = new Set<string>()

  /** Notes the untried PRs `s` shows as asked for, and says whether any was not yet. */
  function ask(id: string, s: TabLinks): boolean {
    const previous = askedFor.get(id)
    const current = untriedPrs(s)
    if (current.length === 0) {
      askedFor.delete(id)
      return false
    }
    askedFor.set(id, new Set(current))
    return current.some(ref => !previous?.has(ref))
  }

  /** Each session's reads run one at a time, in the order the saves came. */
  function heard(id: string): Promise<void> {
    const current = reading.get(id)
    if (current) {
      isHeardAgain.add(id)
      return current
    }
    const run = Promise.resolve().then(async () => {
      try {
        do {
          isHeardAgain.delete(id)
          const state = await read(id).catch(() => null)
          if (state && ask(id, state)) fetchPrsNow(id)
        } while (isHeardAgain.has(id))
      } finally {
        reading.delete(id)
      }
    })
    reading.set(id, run)

    return run
  }

  return { asked: (id: string, s: TabLinks) => void ask(id, s), heard }
}
