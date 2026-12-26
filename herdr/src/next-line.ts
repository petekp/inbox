import { nextSession, waitingIn, type NextSession, type NextTab } from '../../core/view/next-session'
import type { ShownTab } from '../../core/view/tabs'
import type { Block } from './blocks'
import type { Heights } from './heights'
import type { PanePages } from './pane-pages'
import type { PaneSight } from './pane-sight'
import type { Sessions } from './scope'
import { stepLine, underMotion, underTimes, type UnderLine, type UnderMotion } from './under-line'

/** What an empty tab draws under its text of the session it points to. */
export type DrawnNext = {
  tab: NextTab
  motion: UnderMotion<NextSession>
  /** Notes whether the pointer is over the line. */
  over: (isOver: boolean) => void
}

/** The line under empty block `id`, by which its size is kept. */
export const nextLineId = (id: string): string => `next ${id}`

const isSameSession = (a: NextSession, b: NextSession) => a.sessionKey === b.sessionKey

const isNextTab = (tab: ShownTab): tab is NextTab => tab === 'needsYou' || tab === 'findings'

/**
 * The line under an empty tab that names the next session to go to, as it comes, changes and goes. While the pointer is
 * over it, it keeps its session, so a press opens the one the person read.
 */
export class NextLine {
  private on = ''
  private isShown = false
  private line: UnderLine<NextSession> | null = null
  /**
   * How many times the pane had been hidden when the line on screen last heard the pointer over it, or null once it left.
   * GPUI reports no pointer that leaves a hidden pane, so a pointer heard before the last time counts as gone. The draws
   * of one line share this object.
   */
  private pointer: { overAt: number | null } = { overAt: null }
  nextAt: number | null = null

  /**
   * Steps the line for a draw of `blocks` on the session's page of `pages`, or on none. An empty text that leaves takes
   * the line with it, as it was. `isFirst` says the draw shows no move, as a tab's first or a pane's back in sight.
   */
  draw(
    pages: Pick<PanePages, 'page' | 'sessions'> | null,
    blocks: readonly Block[],
    now: number,
    isFirst: boolean,
    sight: Pick<PaneSight, 'timesHidden'>,
    heights: Pick<Heights, 'get'>,
  ): DrawnNext | null {
    const pageKey = pages?.page.key ?? null
    const tab = pages?.page.ui.tab ?? 'overview'
    const on = `${pageKey} ${tab}`
    const isSameTab = this.on === on
    const empty = blocks.find(b => b.kind === 'empty')
    const last = isSameTab && this.isShown ? this.line : null
    this.on = on
    this.isShown = empty !== undefined
    if (pages === null || pageKey === null || !isNextTab(tab)) this.line = null
    else if (empty) {
      const height = heights.get(nextLineId(empty.id))
      const held = this.pointer.overAt === sight.timesHidden ? this.held(last, pages.sessions, tab) : null
      this.line = this.stepped(last, held ?? nextSession(pages.sessions, pageKey, tab), now, isFirst, height)
    } else if (!isSameTab) this.line = null
    const motion = underMotion(this.line, now)
    const changesAt = underTimes(this.line).filter(at => at > now)
    this.nextAt = changesAt.length > 0 ? Math.min(...changesAt) : null
    const { pointer } = this
    if (motion === null || !isNextTab(tab)) return null
    const over = (isOver: boolean) => {
      pointer.overAt = isOver ? sight.timesHidden : null
    }

    return { tab, motion, over }
  }

  private stepped(
    last: UnderLine<NextSession> | null,
    next: NextSession | null,
    now: number,
    isFirst: boolean,
    height: number | undefined,
  ): UnderLine<NextSession> | null {
    const atRest = next && { line: next, since: -Infinity, isLeaving: false, isInput: false }
    const line = last === null || isFirst ? atRest : stepLine(last, next, true, now, false, isSameSession, height)
    const isSameLine = last !== null && line !== null && !line.isLeaving && isSameSession(last.line, line.line)
    if (!isSameLine) this.pointer = { overAt: null }

    return line
  }

  /** The session under the pointer, with what waits there now, or as it was once nothing does. */
  private held(last: UnderLine<NextSession> | null, { tree }: Sessions, tab: NextTab): NextSession | null {
    if (last === null || last.isLeaving) return null
    const listed = tree.byKey.get(last.line.sessionKey)

    return listed ? (waitingIn(listed.summary, tab) ?? last.line) : null
  }
}
