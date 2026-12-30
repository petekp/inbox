import { fade, fadeShown, lowerLines, opacityOf } from './tab-glide'
import type { LowerLines } from './tab-glide'

/** A row's title in each form: its line's title, or its settled line's. */
export const TITLE = '.title-part, .what'

/** The title a row shows now: its closed form while that shows over the open one, else the first it draws. */
export function shownTitle(row: Element): HTMLElement | null {
  const short = row.querySelector<HTMLElement>('.text.short')
  const isShort = short !== null && (fadeShown(short) ?? 0) > 0.5

  return (isShort ? short : row).querySelector<HTMLElement>(TITLE)
}

/**
 * How a row draws its title: at which opacity, in its closed form over its open one (`isShort`) or not, and its lower
 * lines from which place in the title, at which opacity.
 */
export type TitleDrawn = { shown: number; isShort: boolean; lower: LowerLines }

const WHOLE: LowerLines = { cut: 0, lower: 1 }

const AT_REST: TitleDrawn = { shown: 1, isShort: false, lower: WHOLE }

/** How a title a row has not drawn yet shows. */
export const UNDRAWN: TitleDrawn = { ...AT_REST, shown: 0 }

/** The lower lines of `title` as a fade of `el`, which holds it, draws them, or whole when none does. */
function lowerIn(el: HTMLElement | null, title: HTMLElement): LowerLines {
  const lines = el && lowerLines(el)

  return lines
    ? { ...lines, cut: lines.cut + el.getBoundingClientRect().top - title.getBoundingClientRect().top }
    : WHOLE
}

export function titleDrawn(row: Element | null): TitleDrawn {
  const title = row && shownTitle(row)
  if (!title) return AT_REST
  const text = title.closest<HTMLElement>('.text')
  const isShort = text?.classList.contains('short') === true
  const [own, ofText] = [lowerIn(title, title), lowerIn(text, title)]

  return { shown: opacityOf(title), isShort, lower: own.lower < ofText.lower ? own : ofText }
}

/** Shows the title of a row at rest as `drawn` says a row on the move drew it: in its closed form, or its open one. */
export function drawTitleAs(row: Element, { isShort }: TitleDrawn) {
  const [full, short] = ['.text:not(.short)', '.text.short'].map(q => row.querySelector<HTMLElement>(q))
  if (!isShort || !full || !short) return
  fade(full, 0, 0, 0, true)
  fade(short, 1, 1, 0, true)
}

/**
 * Where the lines of `title` that `other`, another form of it, lacks start, in px from the top of `el`, which holds
 * `title`. Null when `other` has as many lines.
 */
export function lowerTop(el: HTMLElement, title: HTMLElement, other: HTMLElement): number | null {
  const { bottom } = other.getBoundingClientRect()

  return title.getBoundingClientRect().bottom - bottom >= 0.5 ? bottom - el.getBoundingClientRect().top : null
}

type TextLine = { top: number; left: number; right: number }

/** The lines of text a title draws, and whether its box cuts some of its words. */
function textLines(title: HTMLElement): { lines: TextLine[]; isCut: boolean } {
  const box = title.getBoundingClientRect()
  const range = title.ownerDocument.createRange()
  range.selectNodeContents(title)
  const lines: TextLine[] = []
  let isCut = false
  for (const { top, bottom, left, right } of range.getClientRects()) {
    const middle = (top + bottom) / 2
    if (middle > box.bottom || right > box.right + 0.5) isCut = true
    if (middle > box.bottom) continue
    const line = lines.find(l => Math.abs(l.top - top) < (bottom - top) / 2)
    if (!line) lines.push({ top, left, right })
    else {
      line.left = Math.min(line.left, left)
      line.right = Math.max(line.right, right)
    }
  }

  return { lines, isCut }
}

/** Whether two forms of a title draw the same words in the same places, so only their color can differ. */
export function isDrawnAlike(a: HTMLElement, b: HTMLElement): boolean {
  const [one, two] = [textLines(a), textLines(b)]
  const isNear = (x: number, y: number) => Math.abs(x - y) < 0.5
  const isSameLine = (l: TextLine, i: number) => {
    const m = two.lines[i]

    return m !== undefined && isNear(l.top, m.top) && isNear(l.left, m.left) && isNear(l.right, m.right)
  }

  return (
    a.textContent === b.textContent &&
    one.isCut === two.isCut &&
    one.lines.length === two.lines.length &&
    one.lines.every(isSameLine)
  )
}
