import { type Drawn, edgesOf } from './box-edges'
import type { Painted } from './gpui-stand-in'
import { fills, newBox } from './stand-in-box'

const { CARD_BORDER_PT, LINE_LEADING_PT } = await import('../../core/view/layout')
const { CARD_EDGE, EDGE, FILL_INSET, LINE_HEIGHT, MARK_W } = await import('../src/paint-theme')

type Lines = { fills: number[]; texts: number[] }
export const PAGE_LINES: Lines = { fills: [FILL_INSET], texts: [EDGE] }
export const CARD_LINES: Lines = { fills: [FILL_INSET, FILL_INSET + CARD_BORDER_PT], texts: [CARD_EDGE, EDGE] }

const SLACK = 0.5
const TOP_SLACK = 2

export type Fault = { rule: string; box: string; says: string }

const textIn = (n: Painted): string => (n.text ?? '') + n.kids.map(textIn).join(' ')
const idAbove = (n: Painted): string | null => (n.parent === null ? null : (n.parent.id ?? idAbove(n.parent)))
const nameOf = ({ node: n }: Drawn) => n.id ?? (textIn(n).trim().slice(0, 40) || `a box in ${idAbove(n)}`)
const isIn = (n: Painted, up: Painted): boolean => {
  for (let at: Painted | null = n; at; at = at.parent) if (at === up) return true
  return false
}

const linesOf = (n: Painted) => Object.values(n.box.borders).filter(w => w > 0)
const isMask = (n: Painted) => linesOf(n).some(w => w > 1)
const isShown = (n: Painted) => !isMask(n) && (n.box.isResting || linesOf(n).length === 4)
const isHolding = (n: Painted) => isShown(n) || (n.box.borders.left > 0 && n.box.borders.right > 0)
const hasWords = (n: Painted) => (n.text ?? '').trim() !== '' || n.field !== null
const hasWordsIn = (n: Painted): boolean => hasWords(n) || n.kids.some(hasWordsIn)
const isInk = (n: Painted) => isShown(n) || hasWords(n) || n.box.isShape
const holdsNothing = (n: Painted) => n.kids.length === 0 && !hasWords(n)
const isLayer = (n: Painted) => holdsNothing(n) && !n.box.isShape && n.style.isAbsolute === true
const isMark = (n: Painted) => n.box.isShape || (!holdsNothing(n) && !hasWordsIn(n))
const isBox = (n: Painted) =>
  !isMask(n) && !isMark(n) && n.style.isCentered !== true && (isShown(n) || n.box.pressStyles.some(fills))

const wordsOf = (d: Drawn): Drawn => {
  if (!hasWords(d.node) || isShown(d.node)) return d
  const { top, bottom } = d.inner
  const spare = d.node.style.h === undefined ? 0 : Math.max(0, (d.node.style.h - LINE_HEIGHT) / 2)

  return { ...d, ...d.inner, top: top === null ? null : top + spare, bottom: bottom === null ? null : bottom - spare }
}

const contentOf = (b: Drawn, drawn: Drawn[]): Drawn[] => {
  const within = holdsNothing(b.node) ? b.node.parent : b.node
  if (within === null) return []
  const inner = drawn.filter(
    ({ node }) => node !== b.node && node !== within && isIn(node, within) && isInk(node) && !isLayer(node),
  )
  const isCovered = (d: Drawn) => inner.some(o => o !== d && isShown(o.node) && isIn(d.node, o.node))
  const ownWords = hasWords(b.node) ? [{ ...b, node: { ...b.node, box: newBox() } }] : []

  return [...ownWords, ...inner.filter(d => !isCovered(d))].map(wordsOf)
}

const isAround = (outer: Drawn, inner: Drawn) => {
  const [o, i] = [outer.node, inner.node]
  if (o === i || isMask(o) || !isHolding(o) || (less(inner.left, outer.left) ?? 0) <= 0) return false
  const isBehind = holdsNothing(o) && o.parent !== null && isIn(i, o.parent)

  return isIn(i, o) || isBehind
}

const differ = (a: number, b: number) => Math.abs(a - b) > SLACK
const isStep = (px: number) => px > 0 && !differ(px % MARK_W, 0)
const less = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b)
const least = (all: (number | null)[]) => {
  const got = all.filter(n => n !== null)
  return got.length === 0 ? null : Math.min(...got)
}

type Boxed = Drawn & { content: Drawn[] }

function insideFaults(b: Boxed): string[][] {
  const left = least(b.content.map(d => less(d.left, b.left)))
  const right = least(b.content.map(d => less(d.right, b.right)))
  const upright = b.content.filter(d => !d.node.box.isShape)
  const least0 = (all: (number | null)[]) => least(all.filter(n => n !== null && n >= 0))
  const leadingOf = (d: Drawn) => (isShown(d.node) ? 0 : LINE_LEADING_PT)
  const above = least0(upright.map(d => less(d.top, less(b.top, leadingOf(d)))))
  const below = least0(upright.map(d => less(b.bottom, less(d.bottom, leadingOf(d)))))
  const faults: string[][] = []
  if (left !== null && right !== null && differ(left, right) && !isStep(left - right))
    faults.push(['sides', `${left} left of its content, ${right} right`])
  if (above !== null && below !== null && Math.abs(above - below) > TOP_SLACK)
    faults.push(['above and below', `${above} above its content, ${below} below`])
  if (above !== null && left !== null && right !== null && above - left > LINE_LEADING_PT)
    faults.push(['above and beside', `${above} above its content, ${left} left`])

  return faults
}

function outsideFaults(b: Boxed, holder: Drawn | null, { fills, texts }: Lines): string[][] {
  const [left, right] = [less(b.left, holder?.left ?? 0), less(b.right, holder?.right ?? 0)]
  const [outer, inner] = [holder?.node.box.radius ?? 0, b.node.box.radius]
  const where = holder ? nameOf(holder) : 'the pane'
  const faults: string[][] = []
  if (left !== null && right !== null && differ(left, right) && !isStep(left - right))
    faults.push(['beside', `${left} left, ${right} right in ${where}`])
  if (left !== null && inner > 0 && outer > left && differ(inner, outer - left))
    faults.push(['corner', `${inner}, ${left} inside a corner of ${outer} on ${where}`])
  const isOffLine = (at: number | null) =>
    holder === null && at !== null && at <= EDGE && fills.every(line => differ(at, line))
  if (isOffLine(b.left)) faults.push(['line', `starts at ${b.left}, rows at ${fills[0]}`])
  if (isOffLine(b.right)) faults.push(['line', `ends at ${b.right}, rows at ${fills[0]}`])
  const textRight = least(b.content.map(d => d.right))
  const isAtRight = textRight !== null && textRight < EDGE + MARK_W
  if (holder === null && isAtRight && texts.every(line => differ(textRight, line)))
    faults.push(['line', `its text ends at ${textRight}, other text at ${texts[0]}`])

  return faults
}

export function faultsOn(root: Painted, lines = PAGE_LINES): Fault[] {
  const [, ...drawn] = edgesOf(root, LINE_HEIGHT)
  const boxes = drawn
    .filter(d => isBox(d.node))
    .map(d => ({ ...d, content: contentOf(d, drawn) }))
    .filter(b => b.content.length > 0)

  return boxes.flatMap(b => {
    const [holder = null] = drawn.filter(o => isAround(o, b)).sort((x, y) => (y.left ?? 0) - (x.left ?? 0))

    return [...insideFaults(b), ...outsideFaults(b, holder, lines)].map(([rule = '', says = '']) => ({
      rule,
      says,
      box: nameOf(b),
    }))
  })
}
