import { fadesOn } from './fade-boxes'
import type { Painted } from './gpui-stand-in'
import { type Box, linesOf } from './layout'
import type { Slides } from './slides'

const { LINE_HEIGHT, TEXT } = await import('../src/paint-theme')

const LEADING_PX = (LINE_HEIGHT - TEXT) / 2

const isThroughLetters = (hidden: number, line: number): boolean =>
  hidden % line > LEADING_PX && hidden % line < line - LEADING_PX

export function blockOf(n: Painted): string {
  for (let up: Painted | null = n; up; up = up.parent) if (up.id?.startsWith('box ')) return up.id.slice(4)
  return ''
}

export function placeOf(n: Painted): string {
  for (let up: Painted | null = n; up; up = up.parent) if (fadesOn(up.id)) return up.id ?? ''
  return ''
}

export function textSizeOf(n: Painted): number | null {
  for (let up: Painted | null = n; up; up = up.parent) if (up.box.textSize !== undefined) return up.box.textSize
  return null
}

export function isFormPart(n: Painted): boolean {
  for (let up: Painted | null = n; up; up = up.parent)
    if (up.id?.startsWith('size rest ') || up.id?.startsWith('mark ')) return true
  return false
}

function clippedTexts(
  placed: Map<Painted, Box>,
  slides?: Slides,
): { node: Painted; b: Box; top: number; bottom: number }[] {
  return [...placed].flatMap(([n, b]) => {
    const isText = n.text !== null || n.field !== null
    if (!isText || n.kids.some(k => !k.style.isAbsolute) || b.height <= 0) return []
    const drawn = b.top + (slides?.offsetOf(n) ?? 0)
    let top = drawn
    let bottom = drawn + b.height
    for (let up = n.parent; up; up = up.parent) {
      const clip = placed.get(up)
      if (!up.style.isClipped || !clip) continue
      const clipTop = clip.top + (slides?.offsetOf(up) ?? 0)
      top = Math.max(top, clipTop)
      bottom = Math.min(bottom, clipTop + clip.height)
    }
    return [{ node: n, b: { ...b, top: drawn }, top, bottom }]
  })
}

export const shownTexts = (placed: Map<Painted, Box>) =>
  clippedTexts(placed).map(({ node, b, top, bottom }) => ({ node, share: Math.max(0, bottom - top) / b.height }))

export function cutTexts(placed: Map<Painted, Box>, slides: Slides): { node: Painted; share: number }[] {
  return clippedTexts(placed, slides).flatMap(({ node: n, b, top, bottom }) => {
    const line = n.style.h === undefined ? b.height / linesOf(n) : LINE_HEIGHT
    const space = (b.height - line * linesOf(n)) / 2
    const hiddenAbove = top - b.top - space
    const hiddenBelow = b.top + b.height - space - bottom
    const isAnyShown = Math.min(hiddenAbove, hiddenBelow) < line && bottom > top
    const isCut = isAnyShown && (isThroughLetters(hiddenAbove, line) || isThroughLetters(hiddenBelow, line))

    return isCut ? [{ node: n, share: (bottom - top) / b.height }] : []
  })
}
