import type { ShownPress } from '../../core/view/shown-press'
import { holdsOf } from '../../core/view/ui-controller-reply'
import { viewWithPresses } from './core'
import type { TabView } from './core'
import { localOuts, tabState } from './tab-state'

/** The presses out that the tab draws applied, oldest first. */
const shownPresses = (): ShownPress[] => [...localOuts.values()].flatMap(o => (o.shown ? [o.shown] : []))

const isSameList = (a: readonly ShownPress[], b: readonly ShownPress[]) =>
  a.length === b.length && a.every((s, i) => s === b[i])

let kept: { from: TabView; shown: readonly ShownPress[]; holds: string; view: TabView } | null = null

/**
 * `viewWithPresses` for the presses out that the tab draws applied, under the holds the tab sends now, as it sends them
 * with a press. Kept while `v`, those presses and those holds stay the same.
 */
export function withShownPresses(v: TabView): TabView {
  const shown = shownPresses()
  if (shown.length === 0) {
    kept = null
    return v
  }
  const now = Date.now()
  const holds = holdsOf(tabState.ui, now)
  const holdsKey = JSON.stringify(holds)
  if (kept !== null && kept.from === v && isSameList(kept.shown, shown) && kept.holds === holdsKey) return kept.view
  const view = viewWithPresses(v, shown, now, holds)
  kept = { from: v, shown, holds: holdsKey, view }

  return view
}
