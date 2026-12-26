import { TAB_ADDRESS } from '../../core/view/mcp-tab'
import { DESKTOP_TOOLS, SIDE_PANE } from './server-tools'

/** How long Antigravity.app gets to read the tool list again before the answer goes out without opening the pane. */
const LIST_READ_MS = 1_000
/** How long the mark outlasts the answer when the pane does not show, since the app opens it only after the answer. */
const MARK_MS = 3_000
/** The longest another conversation's answer waits for the mark to go. */
const OTHER_PANE_MS = 5_000

const MARKED_TOOLS = DESKTOP_TOOLS.map(tool =>
  tool.name === 'record'
    ? { ...tool, _meta: { ui: { resourceUri: TAB_ADDRESS }, 'com.google.antigravity/ui': SIDE_PANE } }
    : tool,
)

/**
 * Opens Inbox in Antigravity.app's side pane. The app opens the pane when a tool whose listing names one answers, and
 * reads the listing again when told that it changed. So `record` names the pane only while one call is answered. The
 * listing is the same for every conversation, so an answer to another one waits until the mark is gone.
 */
export function sidePane({
  notify,
  after,
}: {
  notify?: (message: Record<string, unknown>) => void
  after: (ms: number, fn: () => void) => () => void
}) {
  /** The conversations whose pane is about to open. */
  const opening = new Set<string>()
  let wasReadMarked = false
  const waiting = new Set<{ isMarked: boolean; read: () => void }>()

  const listChanged = () => notify?.({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })

  function done(conversation: string): void {
    if (opening.delete(conversation) && opening.size === 0) listChanged()
  }

  /** Resolves whether the app's newest listing is marked, or unmarked, within `ms`. */
  function untilRead(isMarked: boolean, ms: number): Promise<boolean> {
    const isListed = opening.size > 0 === isMarked
    if (isListed && wasReadMarked === isMarked) return Promise.resolve(true)

    return new Promise(resolve => {
      const cancel = after(ms, () => {
        waiting.delete(waiter)
        resolve(false)
      })
      const waiter = { isMarked, read: () => (cancel(), resolve(true)) }
      waiting.add(waiter)
    })
  }

  return {
    tools(): readonly object[] {
      wasReadMarked = opening.size > 0
      for (const waiter of [...waiting]) {
        if (waiter.isMarked !== wasReadMarked) continue
        waiting.delete(waiter)
        waiter.read()
      }

      return wasReadMarked ? MARKED_TOOLS : DESKTOP_TOOLS
    },
    /** Has the running `record` call's answer open the pane. `onOpening` runs before the answer, once the app will open it. */
    async openAtAnswer(conversation: string, onOpening: () => Promise<void>): Promise<void> {
      if (!notify) return
      const isFirst = opening.size === 0
      opening.add(conversation)
      if (isFirst) listChanged()
      if (!(await untilRead(true, LIST_READ_MS))) return done(conversation)
      await onOpening()
      after(MARK_MS, () => done(conversation))
    },
    /** Keeps the running `record` call's answer from opening a pane while another conversation's is about to. */
    async stayAtAnswer(conversation: string): Promise<void> {
      if (!opening.has(conversation)) await untilRead(false, OTHER_PANE_MS)
    },
    /** Takes the conversation's mark off, once its pane shows or its time is up. */
    done,
  }
}
