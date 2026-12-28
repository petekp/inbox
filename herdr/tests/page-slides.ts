import { SLIDE_MS } from '../src/slide'
import { LEAD, WORKER, found, later, openedOn, selectAsk, type Panel } from './agents'
import { allOf, hostTasks } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

export const WIDTH = 400
export const FRAME_MS = 20

export const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')

export function pagesOn(root: Painted) {
  return allOf(root)
    .filter(n => /^page \d+$/.test(n.id ?? ''))
    .map(page => {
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
  const target = allOf(root).findLast(n => n.id === id)
  if (target === undefined) throw new Error(`${id} is not drawn`)
  panel.click(target)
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
