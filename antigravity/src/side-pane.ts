import { DESKTOP_TOOLS, PANE_META } from './server-tools'

/** How long Antigravity.app gets to read the tool list again before the answer goes out without opening the pane. */
const LIST_READ_MS = 1_000
/**
 * How long the app takes at most to use a list it read. In Antigravity 2.43.1 an answer 1 ms after the read opened no
 * pane, and one 300 ms after it did.
 */
const LIST_USE_MS = 500
/** How long the mark outlasts the answer when the pane does not show, since the app opens it only after the answer. */
const MARK_MS = 3_000
/** The longest another conversation's answer waits for the mark to go. */
const OTHER_PANE_MS = 5_000

/** The answer of one call to `tool` that is about to open its conversation's pane. */
type Opening = { conversation: string; tool: string; isAnswered: boolean; cancelEnd: () => void }

/**
 * Opens Inbox in Antigravity.app's side pane. The app opens the pane when a tool whose listing names one answers, and
 * reads the listing again when told that it changed. So a tool names the pane only while one call to it is answered: a
 * lasting mark would list Inbox twice under the pane's Plugins. The listing is the same for every conversation, so an
 * answer of that tool to another one waits until the mark is gone.
 */
export function sidePane({
  notify,
  after,
}: {
  notify?: (message: Record<string, unknown>) => void
  after: (ms: number, fn: () => void) => () => void
}) {
  const openings = new Set<Opening>()
  /** The marked tools of each listing the app may still act on: the one it uses, then those it read since. */
  let listings: ReadonlySet<string>[] = [new Set()]
  const waiting = new Set<{ isReady: () => boolean; done: () => void }>()

  const markedTools = () => new Set([...openings].map(opening => opening.tool))
  const markedNames = () => [...markedTools()].sort().join()

  function change(update: () => void): void {
    const before = markedNames()
    update()
    if (markedNames() !== before) notify?.({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
  }

  function end(opening: Opening): void {
    opening.cancelEnd()
    change(() => openings.delete(opening))
  }

  /** Resolves whether every listing the app may act on marks `tool`, or leaves it unmarked, within `ms`. */
  function untilUsed(tool: string, isMarked: boolean, ms: number): Promise<boolean> {
    const isReady = () => [markedTools(), ...listings].every(marked => marked.has(tool) === isMarked)
    if (isReady()) return Promise.resolve(true)

    return new Promise(resolve => {
      const cancel = after(ms, () => {
        waiting.delete(waiter)
        resolve(false)
      })
      const waiter = { isReady, done: () => (cancel(), resolve(true)) }
      waiting.add(waiter)
    })
  }

  /** Drops the listings before `listing`, which the app now uses. */
  function used(listing: ReadonlySet<string>): void {
    listings = listings.slice(Math.max(0, listings.indexOf(listing)))
    for (const waiter of [...waiting]) {
      if (!waiter.isReady()) continue
      waiting.delete(waiter)
      waiter.done()
    }
  }

  return {
    tools(): readonly object[] {
      const listing = markedTools()
      listings.push(listing)
      after(LIST_USE_MS, () => used(listing))

      return DESKTOP_TOOLS.map(tool => (listing.has(tool.name) ? { ...tool, _meta: PANE_META } : tool))
    },
    /**
     * Has the answer of the running call to `tool` open the pane, and resolves whether the app will open it. `onOpening`
     * runs before the answer, once it will.
     */
    async openAtAnswer(conversation: string, tool: string, onOpening?: () => Promise<void>): Promise<boolean> {
      if (!notify) return false
      const opening: Opening = { conversation, tool, isAnswered: false, cancelEnd: () => undefined }
      change(() => openings.add(opening))
      if (!(await untilUsed(tool, true, LIST_READ_MS + LIST_USE_MS))) {
        end(opening)
        return false
      }
      await onOpening?.()
      opening.isAnswered = true
      opening.cancelEnd = after(MARK_MS, () => end(opening))

      return true
    },
    /** Keeps the answer of the running call to `tool` from opening a pane while that of another call is about to. */
    async stayAtAnswer(conversation: string, tool: string): Promise<void> {
      const isOpening = [...openings].some(opening => opening.conversation === conversation && opening.tool === tool)
      if (!isOpening) await untilUsed(tool, false, OTHER_PANE_MS)
    },
    /** Takes the conversation's mark off once its pane shows. A pane that was open before the answer keeps the mark. */
    shown(conversation: string): void {
      for (const opening of [...openings]) {
        if (opening.conversation === conversation && opening.isAnswered) end(opening)
      }
    },
  }
}
