import { shownTabs } from '../../core/view/tabs'
import { isKeyStop, type Block, type Button } from './blocks'
import type { DrawMemory } from './draw-memory'
import { keyMove, rowStepOf, type KeyTab } from './keys'
import type { LookContext } from './look-presses'
import type { PaneContext } from './paint-context'
import { applyKeyEvent, type DrawnOn } from './page-rows'
import type { ListScroll } from './paint-list'
import type { DrawnKeys } from './paint-render-host'
import type { PaneSteps } from './paint-steps'
import type { PanePages } from './pane-pages'
import type { TypedKey } from './paint-screen'
import { isLocked } from './row-lock'

/** What the keys use of the pane. */
type KeysPane = {
  readonly steps: PaneSteps
  readonly pages: PanePages
  readonly drawn: DrawMemory
  readonly blocks: Block[]
  readonly scroll: ListScroll | null
  /** When the person last moved or pressed. */
  readonly movedAt: number
  /** The pages the person's moves lead to, drawn or not. */
  nextPages(): PanePages
  movePage(place: string, move: (pages: PanePages) => void, cx: PaneContext): void
  pressButton(on: DrawnOn, button: Button, by: { isKey: boolean; isAll: boolean }, cx: PaneContext): void
  focusTerminal(): void
}

function tabsOf(pages: PanePages): KeyTab[] {
  if (pages.top.is !== 'session') return []

  return shownTabs().map(({ id }) => ({ id, isSelected: id === pages.page.ui.tab }))
}

/** What a key that names no row acts on, on `pages` that no draw shows yet. */
const aheadOn = ({ page, list }: PanePages): DrawnOn => ({
  page,
  view: null,
  all: list && { list, rows: list.drawn },
  runs: null,
})

/**
 * Runs the move each key makes. While the person's last move to a page or tab is not drawn yet, a key that moves counts
 * from where that move leads, so none is lost: `j` and `k` wait for the rows of that page.
 */
export class KeyMoves {
  /** How many rows down `j` and `k` moved on a page that is not drawn yet. Up counts below 0. */
  private rowsAhead = 0

  constructor(private readonly pane: KeysPane) {}

  /**
   * Runs `key` on the page `drawn` shows. Gives whether the key does anything there. While a key is held, only one that
   * moves over the rows or the tabs runs again.
   */
  run(
    drawn: DrawnKeys,
    { keystroke: key, is_held: isHeld }: TypedKey,
    typing: string | null,
    cx: PaneContext,
  ): boolean {
    const { pane } = this
    const ahead = pane.steps.isPageBehind ? pane.nextPages() : null
    const { place, isHelpShown } = ahead ?? drawn
    const rowStep = rowStepOf(key)
    const isForRowsAhead = ahead !== null && rowStep !== null && typing === null && !isHelpShown
    if (isForRowsAhead) {
      cx.stop_propagation()
      this.rowsAhead += rowStep
      return true
    }
    const tabs = ahead ? tabsOf(ahead) : drawn.tabs
    const isBehind = (blockId?: string) =>
      pane.steps.isBehind(blockId) || (blockId === undefined && drawn.page.hasNewPress)
    const isOutOfView = (blockId: string, button?: Button) =>
      (button ? pane.scroll?.isButtonInView(blockId, button.id) : pane.scroll?.isInView(blockId)) === false
    const move = keyMove(key, tabs, drawn.blocks, typing, isHelpShown, isBehind, isOutOfView)
    const { here } = (ahead ?? pane.pages).bar
    const hasNothingToDo = move === null || (move.is === 'here' && here === null)
    if (hasNothingToDo) return false
    cx.stop_propagation()
    const canRepeat = move.is === 'tab' || (move.is === 'event' && move.event.type === 'step')
    if (isHeld && !canRepeat) return true
    const showSelected = () => {
      pane.scroll?.showSelected()
      cx.notify()
    }
    const toPage = (turn: (pages: PanePages) => void) => {
      this.rowsAhead = 0
      pane.movePage(place, turn, cx)
    }
    if (move.is === 'help') toPage(pages => pages.toggleHelp(cx))
    else if (move.is === 'back') toPage(pages => pages.back(cx))
    else if (move.is === 'here') toPage(pages => here && pages.openHere(here.key, cx))
    else if (move.is === 'open') toPage(pages => pages.open(move.key, cx, move.line))
    else if (move.is === 'tab') toPage(pages => pages.pick(move.tab, cx))
    else if (move.is === 'leave') pane.focusTerminal()
    else if (move.is === 'show-selected') showSelected()
    else if (move.is === 'show-button') {
      pane.scroll?.showButton(move.rowId, move.button.id)
      cx.notify()
    } else if (move.is === 'press') {
      const isWaiting = isLocked(pane.drawn.lock, move.button, Date.now())
      if (!isWaiting) pane.pressButton(drawn, move.button, { isKey: true, isAll: false }, cx)
    } else {
      applyKeyEvent(typing === null && ahead ? aheadOn(ahead) : drawn, move.event, cx)
      const isUndoOnAll = move.event.type === 'undo-key' && drawn.all !== null
      if (move.event.type === 'step' || isUndoOnAll) showSelected()
    }

    return true
  }

  /** Moves over the rows of a page a draw turned to by the `j` and `k` pressed before it, in a call of its own. */
  turned(cx: LookContext): void {
    if (this.rowsAhead === 0 || this.pane.steps.isPageBehind) return
    this.pane.steps.moved()
    cx.timer.after(0, own => {
      const { pages, blocks, drawn } = this.pane
      const ids = blocks.filter(isKeyStop).map(b => b.id)
      const by = this.rowsAhead > 0 ? 1 : -1
      const isOnRows = pages.typing === null && !pages.isHelpShown && ids.length > 0
      for (let left = Math.abs(this.rowsAhead); isOnRows && left > 0; left -= 1)
        applyKeyEvent(drawn.on, { type: 'step', by, ids }, own)
      if (isOnRows) this.pane.scroll?.showSelected()
      this.rowsAhead = 0
      own.notify()
    })
  }
}
