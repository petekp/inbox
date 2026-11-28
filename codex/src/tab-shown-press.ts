import type { ShownPress } from '../../core/view/shown-press'
import { viewWithPresses } from './core'
import type { TabView } from './core'
import { localOuts } from './tab-state'

/** The presses out that the tab draws applied, oldest first. */
const shownPresses = (): ShownPress[] => [...localOuts.values()].flatMap(o => (o.shown ? [o.shown] : []))

const isSameList = (a: readonly ShownPress[], b: readonly ShownPress[]) =>
  a.length === b.length && a.every((s, i) => s === b[i])

let kept: { from: TabView; shown: readonly ShownPress[]; view: TabView } | null = null

/** `viewWithPresses` for the presses out that the tab draws applied, kept while `v` and those presses stay the same. */
export function withShownPresses(v: TabView): TabView {
  const shown = shownPresses()
  if (kept !== null && kept.from === v && isSameList(kept.shown, shown)) return kept.view
  const view = viewWithPresses(v, shown, Date.now())
  kept = { from: v, shown, view }

  return view
}
