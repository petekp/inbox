import { shownTabs } from '../../core/view/tabs'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import { isKeyStop, type Block, type Button, type RowBlock } from './blocks'
import type { DrawMemory } from './draw-memory'
import { keyMove, rowStepOf, type KeyTab } from './keys'
import type { LookContext } from './look-presses'
import type { PaneContext } from './paint-context'
import { applyKeyEvent, type DrawnOn } from './page-rows'
import type { ListScroll } from './paint-list'
import type { DrawnKeys } from './paint-scope'
import type { PaneSteps } from './paint-steps'
import type { PanePages } from './pane-pages'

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

const rowIn = (blocks: readonly Block[], rowId: string): RowBlock | undefined =>
  blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === rowId)

/** Whether row `now` asks something else than `was`, or the key of `button` answers it with other words. */
function asksAnew(was: RowBlock | undefined, now: RowBlock | undefined, button: Button): boolean {
  if (was === undefined || now === undefined) return false
  const before = was.buttons.find(b => b.hotkey === button.hotkey)
  const isOtherAnswer = before !== undefined && before.label !== button.label

  return was.title !== now.title || isOtherAnswer
}

/**
 * Runs the move each key makes. While the person's last move to a page or tab is not drawn yet, a key that moves counts
 * from where that move leads, so none is lost: `j` and `k` wait for the rows of that page.
 */
export class KeyMoves {
  /** How many rows down `j` and `k` moved on a page that is not drawn yet. Up counts below 0. */
  private rowsAhead = 0

  /** The row a key last pressed a button of or submitted the reply of, as it was drawn, and the pane's `movedAt` then. */
  private pressed: { rowId: string; row: RowBlock | undefined; at: number; movedAt: number } | null = null

  constructor(private readonly pane: KeysPane) {}

  /**
   * Whether a key press on row `rowId` comes so soon after one on another row, or on another question of its own, that
   * the person can't have read it. Reply still opens its field, and the hold ends once the person moves.
   */
  private isTooSoonOn(rowId: string, button: Button, blocks: readonly Block[]): boolean {
    if (this.pressed === null || button.does.is === 'type') return false
    const { rowId: pressedId, row, at, movedAt } = this.pressed
    const isJustPressed = Date.now() < at + PRESS_GUARD_MS && this.pane.movedAt === movedAt

    return isJustPressed && (rowId !== pressedId || asksAnew(row, rowIn(blocks, rowId), button))
  }

  /** Notes that a key just pressed a button of row `rowId` or submitted its reply. */
  pressedOn(rowId: string, blocks: readonly Block[] = this.pane.blocks): void {
    this.pressed = { rowId, row: rowIn(blocks, rowId), at: Date.now(), movedAt: this.pane.movedAt }
  }

  private press(drawn: DrawnKeys, button: Button, rowId: string | null, cx: PaneContext): void {
    if (rowId !== null && this.isTooSoonOn(rowId, button, drawn.blocks)) return
    this.pane.pressButton(drawn, button, { isKey: true, isAll: false }, cx)
    if (rowId !== null) this.pressedOn(rowId, drawn.blocks)
  }

  /** Runs `key` on the page `drawn` shows. Gives whether the key does anything there. */
  run(drawn: DrawnKeys, key: string, typing: string | null, cx: PaneContext): boolean {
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
    const isOutOfView = (blockId: string) => pane.scroll?.isInView(blockId) === false
    const move = keyMove(key, tabs, drawn.blocks, typing, isHelpShown, isBehind, isOutOfView)
    const { here } = (ahead ?? pane.pages).bar
    const hasNothingToDo = move === null || (move.is === 'here' && here === null)
    if (hasNothingToDo) return false
    cx.stop_propagation()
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
    else if (move.is === 'press') this.press(drawn, move.button, move.rowId, cx)
    else {
      applyKeyEvent(typing === null && ahead ? aheadOn(ahead) : drawn, move.event, cx)
      if (move.event.type === 'step') showSelected()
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
