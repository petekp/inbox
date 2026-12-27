import type { NextTab } from '../../core/view/empty-tab'
import type { ShownTab } from '../../core/view/tabs'

/** The shared value that lists the tabs some session has had a row on. Herdr saves it across restarts. */
const USED_TABS_KEY = 'inbox.used-tabs'

/** The Herdr app's calls for shared values, which `main.ts` passes in. Older Herdr apps have none. */
type App = { shared?(key: string): unknown; setShared?(key: string, value: unknown): unknown }

type Tasks = { startTask(body: () => Promise<void>, refused: () => void): void }

/** Which tabs some session has had a row on, so that an empty tab explains itself only before that. */
export class UsedTabs {
  constructor(private readonly app: App) {}

  private get saved(): readonly unknown[] {
    const saved = this.app.shared?.(USED_TABS_KEY)
    return Array.isArray(saved) ? saved : []
  }

  has(tab: ShownTab): boolean {
    return this.saved.includes(tab)
  }

  /** Saves that `tab` was used, in a task of its own. */
  note(tab: NextTab, cx: Tasks): void {
    if (this.has(tab)) return
    cx.startTask(
      async () => {
        if (!this.has(tab)) this.app.setShared?.(USED_TABS_KEY, [...this.saved, tab])
      },
      () => {},
    )
  }
}
