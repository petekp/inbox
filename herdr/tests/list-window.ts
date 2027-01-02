import { EDGE, END_SPACE, LINE } from '../src/paint-theme'
import { type Panel, activePage, found, later } from './agents'
import { FRAME_MS } from './frame-grid'
import { allOf } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { layout } from './layout'
import { SizeReports } from './size-reports'
import { Springs } from './test-springs'

const WIDTH = 300

export class ListWindow {
  private readonly springs = new Springs()
  private readonly slides = new Springs('top')
  private readonly reports = new SizeReports()
  private placed = new Map<Painted, { top: number; height: number }>()

  constructor(
    private readonly panel: Panel,
    public height: number,
  ) {}

  private get list(): Painted {
    return found(activePage(this.panel.drawOnce()), 'inbox-list')
  }

  get scroll() {
    const { scroll } = this.list
    if (!scroll) throw new Error('the list tracks no scroll position')
    return scroll
  }

  wheelTo(y: number) {
    const { scroll, wheel } = this.list
    if (!scroll || !wheel) throw new Error('the list takes no wheel')
    scroll.y = y
    wheel({}, this.panel.cx)
  }

  wheelBy(by: number) {
    const { scroll, wheel } = this.list
    if (!scroll || !wheel) throw new Error('the list takes no wheel')
    scroll.scrolledTo = []
    scroll.y += by
    wheel({}, this.panel.cx)
  }

  point() {
    const { pointer } = this.list
    if (!pointer) throw new Error('the list takes no pointer')
    pointer({}, this.panel.cx)
  }

  dragBarTo(y: number) {
    this.pressBarAt(y)
    const move = this.list.windowPointer
    if (!move) throw new Error('The list has no pointer handler')
    move({ pressed_button: 'left' }, this.panel.cx)
  }

  pressBarAt(y: number) {
    this.pressWindow({ x: -4, y: 40 })
    this.scroll.y = y
  }

  pressWindow(fromTopRight: { x: number; y: number }) {
    const press = allOf(activePage(this.panel.drawOnce())).find(n => n.windowPress !== null)?.windowPress
    if (!press) throw new Error('The active page has no window press handler')
    press({ local_position: fromTopRight }, this.panel.cx)
  }

  press(key: string) {
    this.panel.press(key, this.panel.drawOnce())
  }

  async frame(isStepDue = false, isPageDue = true) {
    const { panel, height } = this
    later(FRAME_MS)
    if (isStepDue) panel.panel.steps.sized(true)
    const root = isPageDue ? panel.drawAsked() : panel.drawOnce()
    const list = found(activePage(root), 'inbox-list')
    this.springs.declare(list)
    this.slides.declare(list)
    const shown = this.springs.shown()
    const slid = this.slides.shown()
    const { placed, sized, floating } = layout(list, id => shown.get(id), parseFloat(LINE), WIDTH)
    this.placed = placed
    const { scroll } = list
    if (!scroll) throw new Error('the list tracks no scroll position')
    scroll.viewport = height
    scroll.settle(
      list.kids.map(kid => {
        const { top, height: tall } = placed.get(kid) ?? { top: 0, height: 0 }
        return { top: top + (slid.get(kid.id ?? '') ?? 0), height: tall }
      }),
    )
    const selected = panel.panel.blocks.find(b => 'isSelected' in b && b.isSelected)
    const row = selected && allOf(list).find(n => n.id === `fit ${selected.id}`)
    const box = row && placed.get(row)
    const sizes = [...sized, ...floating].map(({ node, height: tall }) => ({
      node,
      size: { width: WIDTH, height: node === list ? height : tall },
    }))
    this.reports.report(sizes, allOf(root), panel.cx)
    this.springs.step(FRAME_MS)
    this.slides.step(FRAME_MS)
    if (isPageDue) {
      panel.panel.steps.startHanded(panel.panel.steps.contextOf(panel.cx as never))
      await panel.settle()
    }

    return { id: selected?.id, top: box ? box.top - scroll.y : NaN, height: box?.height ?? NaN, y: scroll.y }
  }

  async frames(count: number, stepsEvery = 1) {
    const shown = []
    for (let at = 0; at < count; at += 1) shown.push(await this.frame(at % stepsEvery === 0, at % stepsEvery === 0))
    return shown
  }

  placeOf(is: (node: Painted) => boolean) {
    const [, box] = [...this.placed].find(([node]) => is(node)) ?? []
    if (!box) throw new Error('the list draws no such element')
    return { top: box.top - this.scroll.y, height: box.height }
  }

  isButtonShown(rowId: string | undefined, label: string) {
    const row = [...this.placed.keys()].find(node => node.id === `row ${rowId}`)
    const button = row && allOf(row).find(node => node.label === label)
    const { top, height } = this.placeOf(node => node === button)
    const over = Math.min(0, button?.style.mt ?? 0)
    const under = Math.min(0, button?.style.mb ?? 0)
    return top - over > EDGE - 1 && top + height + under < this.height - END_SPACE + 1
  }

  isKeyShown(key: string) {
    const row = this.panel.panel.blocks.find(b => b.kind === 'row' && b.isSelected)
    const button = row?.kind === 'row' ? row.buttons.find(b => b.hotkey === key) : undefined
    if (!button) throw new Error(`the selected row has no button for ${key}`)
    return this.isButtonShown(row?.id, button.label)
  }

  isWhole({ top, height }: { top: number; height: number }) {
    const room = this.height - EDGE - END_SPACE
    const isFromTop = Math.abs(top - EDGE) < 2
    return height > room ? isFromTop : top > EDGE - 1 && top + height < this.height - END_SPACE + 1
  }
}
