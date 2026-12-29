import { SLIDE_MS } from '../src/slide'
import { LEAD, WORKER, type Panel, activePage, found, later, openedOn, pageBoxes, selectAsk } from './agents'
import { allOf, hostTasks } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

export const WIDTH = 400
export const FRAME_MS = 20

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')

export function pagesOn(root: Painted) {
  return pageBoxes(root).map(page => {
    const title = allOf(page).find(n => n.id === 'page-title')
    if (title === undefined) throw new Error('a page has no title')
    return { box: page.id, title: textOf(title), left: page.style.left }
  })
}

export const lefts = (root: Painted) => pagesOn(root).map(({ title, left }) => [title, left])

export const drawAfter = (panel: Panel, ms: number) => {
  later(ms)
  hostTasks().runWaiting(ms)
  return panel.paint()
}

export const pressOnTop = (panel: Panel, root: Painted, id: string) => {
  panel.click(found(activePage(root), id))
}

export function finishSlide(panel: Panel) {
  if (panel.panel.drawn.slide.length < 2) return
  drawAfter(panel, FRAME_MS)
  const root = drawAfter(panel, SLIDE_MS * 2)
  if (pagesOn(root).length !== 1) throw new Error('The previous page is still on screen')
}

export function measure(panel: Panel) {
  panel.measure(n => ({ width: WIDTH, height: n.id === 'inbox-list' ? 2_000 : 8 }))
  drawAfter(panel, SLIDE_MS * 2)
}

export async function measuredOn(at: typeof LEAD): Promise<Panel> {
  const panel = await openedOn(at)
  if (at === LEAD) selectAsk(panel, WORKER)
  measure(panel)
  return panel
}

export const pageOf = (root: Painted, name: string): Painted => {
  const { box } = pagesOn(root).find(({ title }) => title === name) ?? {}
  if (box == null) throw new Error(`${name} is not on the pane`)
  return found(root, box)
}
