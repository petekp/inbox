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
/**
 * How long after a question tried to open its pane a conversation may try again. The mark is gone by then and the app
 * uses the list without it, so an answer that waits for that is never held by one mark after another.
 */
const RETRY_MS = MARK_MS + LIST_READ_MS + LIST_USE_MS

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
  let stopped = false
  const timers = new Set<() => void>()
  const later = (ms: number, fn: () => void) => {
    const cancel = after(ms, () => {
      timers.delete(cancel)
      if (!stopped) fn()
    })
    timers.add(cancel)
    return () => {
      timers.delete(cancel)
      cancel()
    }
  }
  const openings = new Set<Opening>()
  /** The conversations where a question tried to open the pane within `RETRY_MS`. */
  const tried = new Set<string>()
  /** The marked tools of each listing the app may still act on: the one it uses, then those it read since. */
  let listings: ReadonlySet<string>[] = [new Set()]
  const waiting = new Set<{ isReady: () => boolean; done: (ready: boolean) => void }>()

  const markedTools = () => new Set([...openings].map(opening => opening.tool))
  const markedNames = () => [...markedTools()].sort().join()

  function change(update: () => void): void {
    const before = markedNames()
    update()
    if (!stopped && markedNames() !== before) notify?.({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
  }

  function end(opening: Opening): void {
    opening.cancelEnd()
    change(() => openings.delete(opening))
  }

  /** Resolves whether every listing the app may act on marks `tool`, or leaves it unmarked, within `ms`. */
  function untilUsed(tool: string, isMarked: boolean, ms: number): Promise<boolean> {
    if (stopped) return Promise.resolve(false)
    const isReady = () => [markedTools(), ...listings].every(marked => marked.has(tool) === isMarked)
    if (isReady()) return Promise.resolve(true)

    return new Promise(resolve => {
      const cancel = after(ms, () => {
        waiting.delete(waiter)
        resolve(false)
      })
      const waiter = { isReady, done: (ready: boolean) => (cancel(), resolve(ready)) }
      waiting.add(waiter)
    })
  }

  /** Drops the listings before `listing`, which the app now uses. */
  function used(listing: ReadonlySet<string>): void {
    listings = listings.slice(Math.max(0, listings.indexOf(listing)))
    for (const waiter of [...waiting]) {
      if (!waiter.isReady()) continue
      waiting.delete(waiter)
      waiter.done(true)
    }
  }

  /**
   * Has the answer of the running call to `tool` open the pane. Resolves whether the app will open it, if the
   * conversation is on screen.
   */
  async function openAtAnswer(conversation: string, tool: string): Promise<boolean> {
    if (stopped || !notify) return false
    const opening: Opening = { conversation, tool, isAnswered: false, cancelEnd: () => undefined }
    change(() => openings.add(opening))
    if (!(await untilUsed(tool, true, LIST_READ_MS + LIST_USE_MS))) {
      end(opening)
      return false
    }
    if (stopped) return false
    opening.isAnswered = true
    opening.cancelEnd = later(MARK_MS, () => end(opening))

    return true
  }

  /** Keeps the answer of the running call to `tool` from opening a pane while that of another call is about to. */
  async function stayAtAnswer(conversation: string, tool: string): Promise<void> {
    const isOpening = [...openings].some(opening => opening.conversation === conversation && opening.tool === tool)
    if (!isOpening) await untilUsed(tool, false, OTHER_PANE_MS)
  }

  return {
    stop() {
      stopped = true
      for (const cancel of timers) cancel()
      timers.clear()
      for (const waiter of waiting) waiter.done(false)
      waiting.clear()
      openings.clear()
      tried.clear()
      listings = []
    },
    openAtAnswer,
    stayAtAnswer,
    /** Has the answer of the running `record` call open the pane, unless a question just did in this conversation. */
    async openAtQuestion(conversation: string): Promise<void> {
      if (tried.has(conversation)) return stayAtAnswer(conversation, 'record')
      tried.add(conversation)
      await openAtAnswer(conversation, 'record')
      if (!stopped) later(RETRY_MS, () => tried.delete(conversation))
    },
    tools(): readonly object[] {
      const listing = markedTools()
      listings.push(listing)
      if (!stopped) later(LIST_USE_MS, () => used(listing))

      return DESKTOP_TOOLS.map(tool => (listing.has(tool.name) ? { ...tool, _meta: PANE_META } : tool))
    },
    /** Takes the conversation's mark off once its pane shows. A pane that was open before the answer keeps the mark. */
    shown(conversation: string): void {
      for (const opening of [...openings]) {
        if (opening.conversation === conversation && opening.isAnswered) end(opening)
      }
    },
  }
}
