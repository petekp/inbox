import { type Drawn, edgesOf } from './box-edges'
import type { Painted } from './gpui-stand-in'
import { fills, newBox } from './stand-in-box'

const { TEXT_END_BEARING_PT, CARD_BORDER_PT, CARD_RADIUS_PT, RESPONSE_LEAD_PT } = await import('../../core/view/layout')
const {
  BOX_RADIUS,
  BUTTON_H,
  BUTTON_LABEL_X,
  CARD_EDGE,
  EDGE,
  FILL_INSET,
  FILL_RADIUS,
  HELP_COLUMN,
  HELP_INDENT,
  INSET,
  LINE_HEIGHT,
  MARK_W,
  TEXT,
  TEXT_PILL_PAD_X,
} = await import('../src/paint-theme')
const { PAGE_ARROW_W } = await import('../src/paint-chevron')

const CAPITAL_SHARE = 0.71
const ABOVE_CAPITALS = (LINE_HEIGHT - CAPITAL_SHARE * TEXT) / 2

type Lines = { fill: number; frame: number; corner: number; starts: number[]; ends: number[] }
const PAGE: Lines = { fill: FILL_INSET, frame: FILL_INSET, corner: FILL_RADIUS, starts: [EDGE], ends: [EDGE] }
const CARD: Lines = {
  fill: FILL_INSET + CARD_BORDER_PT,
  frame: FILL_INSET,
  corner: CARD_RADIUS_PT - CARD_BORDER_PT,
  starts: [CARD_EDGE],
  ends: [CARD_EDGE, CARD_EDGE - TEXT_END_BEARING_PT, CARD_EDGE + PAGE_ARROW_W + INSET],
}
const PAGE_LINES = [PAGE]
export const CARD_LINES = [CARD, PAGE]
export const HELP_LINES = [{ ...PAGE, starts: [EDGE, EDGE + HELP_INDENT + HELP_COLUMN] }]

const SLACK = 0.5
const TOP_SLACK = 2

type Fault = { rule: string; box: string; says: string }

const textIn = (n: Painted): string => (n.text ?? '') + n.kids.map(textIn).join(' ')
const idAbove = (n: Painted): string | null => (n.parent === null ? null : (n.parent.id ?? idAbove(n.parent)))
const nameOf = ({ node: n }: Drawn) => n.id ?? (textIn(n).trim().slice(0, 40) || `a box in ${idAbove(n)}`)
const isIn = (n: Painted, up: Painted): boolean => {
  for (let at: Painted | null = n; at; at = at.parent) if (at === up) return true
  return false
}

const isOnCards = (lines: Lines[]) => lines.includes(CARD)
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
const isBox = (n: Painted) => !isMask(n) && !isMark(n) && (isShown(n) || n.box.pressStyles.some(fills))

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

const differ = (a: number, b: number) => Math.abs(a - b) > SLACK
const isStep = (px: number) => px > 0 && !differ(px % MARK_W, 0)
const less = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b)
const least = (all: (number | null)[]) => {
  const got = all.filter(n => n !== null)
  return got.length === 0 ? null : Math.min(...got)
}

const isBordered = (n: Painted) => n.box.borders.left > 0 && n.box.borders.right > 0
const isCut = (n: Painted) => n.parent?.style.isClipped === true && n.parent.style.h !== undefined
const hasField = (n: Painted): boolean => n.field !== null || n.kids.some(hasField)

const isAround = (outer: Drawn, inner: Drawn) => {
  const [o, i] = [outer.node, inner.node]
  if (o === i || isMask(o) || !isHolding(o) || (less(inner.left, outer.left) ?? 0) <= 0) return false
  const isBehind = holdsNothing(o) && o.parent !== null && isIn(i, o.parent)

  return isIn(i, o) || isBehind
}

function insetOf(n: Painted, side: 'left' | 'right'): number {
  const [pad, margin] = side === 'left' ? (['pl', 'ml'] as const) : (['pr', 'mr'] as const)
  const own = n.box.borders[side] + (n.style[pad] ?? 0)
  const kids = n.kids.filter(k => !k.style.isAbsolute && !k.box.isHidden && k.style.opacity !== 0 && k.style.h !== 0)
  if (hasWords(n) || kids.length === 0) return own
  const ends = n.flow === 'column' ? kids : kids.slice(...(side === 'left' ? [0, 1] : [-1]))

  return own + Math.min(...ends.map(k => (k.style[margin] ?? 0) + (isShown(k) || isMark(k) ? 0 : insetOf(k, side))))
}

type Boxed = Drawn & { content: Drawn[] }

function insideFaults(b: Boxed, lines: Lines[]): string[][] {
  const left = least(b.content.map(d => less(d.left, b.left)))
  const right = least(b.content.map(d => less(d.right, b.right)))
  const upright = b.content.filter(d => !d.node.box.isShape)
  const least0 = (all: (number | null)[]) => least(all.filter(n => n !== null && n >= 0))
  const spaceIn = (d: Drawn) => (isShown(d.node) ? 0 : ABOVE_CAPITALS)
  const above = least0(upright.map(d => less(d.top, less(b.top, spaceIn(d)))))
  const below = least0(upright.map(d => less(b.bottom, less(d.bottom, spaceIn(d)))))
  const faults: string[][] = []
  const isEven = (end: number) => left !== null && (!differ(left, end) || isStep(left - end))
  const isAgeAtEnd = right !== null && isOnCards(lines) && isEven(right + TEXT_END_BEARING_PT)
  if (left !== null && right !== null && !isEven(right) && !isAgeAtEnd)
    faults.push(['sides', `${left} left of its content, ${right} right`])
  const isAllText = upright.every(d => !isShown(d.node))
  if (above !== null && below !== null && Math.abs(above - below) > (isAllText ? SLACK : TOP_SLACK))
    faults.push(['above and below', `${above} above its content, ${below} below`])
  if (
    above !== null &&
    left !== null &&
    right !== null &&
    above - left > ABOVE_CAPITALS + SLACK + b.node.box.borders.top
  )
    faults.push(['above and beside', `${above} above its content, ${left} left`])

  return faults
}

function besideFaults(b: Boxed, holder: Drawn | null): string[][] {
  const [left, right] = [less(b.left, holder?.left ?? 0), less(b.right, holder?.right ?? 0)]
  const where = holder ? nameOf(holder) : 'the pane'
  const isUneven = left !== null && right !== null && differ(left, right) && !isStep(left - right)

  return isUneven ? [['beside', `${left} left, ${right} right in ${where}`]] : []
}

const flushFaults = (b: Drawn, drawn: Drawn[]): string[][] =>
  drawn
    .filter(
      o => o.node !== b.node && isShown(o.node) && isIn(b.node, o.node) && b.right !== null && b.right === o.right,
    )
    .flatMap(o => {
      const above = less(b.top, o.top) ?? 0
      return above > SLACK ? [['beside', `touches the right of ${nameOf(o)}, ${above} under its top`]] : []
    })

const cornerFaults = (b: Drawn, drawn: Drawn[]): string[][] =>
  drawn.flatMap(o => {
    const [outer, inner] = [o.node, b.node]
    const isPair = outer !== inner && outer.parent !== null && isIn(inner, outer.parent)
    const areLayers = isCut(inner) && outer.parent === inner.parent
    const [left, right] = [less(b.left, o.left), less(b.right, o.right)]
    if (!isPair || isCut(outer) !== areLayers || left === null || left < 0 || left !== right) return []
    if (!isShown(outer) && !isMask(outer) && !isBox(outer)) return []
    const isRound = outer.box.radius > left || (left === 0 && inner.box.radius > 0)
    const isWrong = isRound && differ(inner.box.radius, outer.box.radius - left)

    return isWrong ? [['corner', `${inner.box.radius}, ${left} inside a corner of ${outer.box.radius}`]] : []
  })

const isButton = (n: Painted) => n.id?.startsWith('button ') === true

const isInFrame = (n: Painted, drawn: Drawn[]) =>
  drawn.some(
    ({ node: o }) => isBordered(o) && linesOf(o).length === 2 && holdsNothing(o) && !!o.parent && isIn(n, o.parent),
  )

function namedCorner(b: Drawn, drawn: Drawn[], lines: Lines[]): number {
  const { node: n } = b
  if (linesOf(n).length === 4) {
    if (isCut(n)) return CARD_RADIUS_PT
    if (n.style.isCentered) return (n.style.h ?? BUTTON_H) / 2
    return hasField(n) && isOnCards(lines) ? FILL_RADIUS : BOX_RADIUS
  }
  const isWide = isOnCards(lines) && !isButton(n) && b.left === CARD.fill && b.right === CARD.fill
  if (isWide && isInFrame(n, drawn)) return 0

  return isWide ? CARD.corner : FILL_RADIUS
}

const namedCornerFaults = (b: Boxed, drawn: Drawn[], lines: Lines[]): string[][] => {
  const isFrameSide = isBordered(b.node) && linesOf(b.node).length === 2
  const hasText = b.content.some(d => hasWordsIn(d.node))
  const named = namedCorner(b, drawn, lines)
  const isWrong = hasText && !isFrameSide && differ(b.node.box.radius, named)

  return isWrong ? [['corner', `${b.node.box.radius}, not ${named}`]] : []
}

const isEnd = (at: number, lines: Lines[]) => lines.some(l => l.ends.some(end => !differ(at, end)))
const isStart = (at: number, lines: Lines[]) =>
  lines.some(l => l.starts.some(start => !differ(at, start) || isStep(at - start)))

function lineFaults(b: Boxed, lines: Lines[]): string[][] {
  const isFramed = isBordered(b.node)
  const label = b.left === null ? null : b.left + insetOf(b.node, 'left')
  const start = least(b.content.map(d => d.left)) ?? label
  const end = least(b.content.map(d => d.right))
  const isControl = isFramed && (b.node.style.isCentered === true || hasField(b.node))
  const isPill = isControl && b.left !== null && isStart(b.left, lines)
  const isEndPill = isControl && b.right !== null && isEnd(b.right, lines)
  const faults: string[][] = []
  const isOff = (at: number, isOwn: (l: Lines) => boolean) =>
    lines.filter(isOwn).every(l => differ(at, isFramed ? l.frame : l.fill))
  const fromStep = b.left === null ? null : b.left - b.nested
  const isWide = b.right !== null && b.right < EDGE
  const isTextButton = isButton(b.node) && start === less(b.left, -TEXT_PILL_PAD_X)
  if (
    fromStep !== null &&
    !isPill &&
    !isTextButton &&
    (fromStep <= EDGE || isWide) &&
    isOff(fromStep, l => start === null || isStart(start, [l]))
  )
    faults.push(['line', `starts at ${b.left}, ${b.nested} nested`])
  if (b.right !== null && !isEndPill && b.right <= EDGE && isOff(b.right, l => end === null || isEnd(end, [l])))
    faults.push(['line', `ends at ${b.right}`])
  if (start !== null && !isPill && !isStart(start, lines)) faults.push(['line', `its text starts at ${start}`])
  if (end !== null && !isEndPill && end < EDGE + MARK_W && !isEnd(end, lines))
    faults.push(['line', `its text ends at ${end}`])

  return faults
}

const isUnderLabel = (text: Drawn, drawn: Drawn[]) =>
  drawn.some(({ node, left, bottom }) => {
    const isPill = isBordered(node) && node.style.isCentered === true
    const drop = less(text.top, bottom)
    const isNext = drop !== null && drop >= 0 && drop < LINE_HEIGHT

    return isPill && isNext && left !== null && text.inner.left === left + BUTTON_LABEL_X
  })

const isAfterArrow = (text: Drawn, drawn: Drawn[], lines: Lines[]) =>
  drawn.some(
    ({ node, left }) =>
      node.box.isShape && left !== null && isStart(left, lines) && less(text.inner.left, left) === RESPONSE_LEAD_PT,
  )

const isSectionTitle = (n: Painted) => n.style.isSemibold === true && /^drawing (scoped-)?group/.test(idAbove(n) ?? '')
const isMarkColumn = (n: Painted) => n.id?.startsWith('mark ') === true

function iconUnder(title: Drawn, drawn: Drawn[]): number | null {
  const under = drawn.slice(drawn.indexOf(title) + 1)
  const next = under.findIndex(d => isSectionTitle(d.node))
  const column = under.slice(0, next < 0 ? undefined : next).find(d => isMarkColumn(d.node))
  if (!column) return null

  return wordsOf(under.find(d => isIn(d.node, column.node) && isInk(d.node)) ?? column).left
}

function textFaults(d: Drawn, drawn: Drawn[], lines: Lines[]): string[][] {
  const { left, right } = d.inner
  const faults: string[][] = []
  const icon = isSectionTitle(d.node) ? iconUnder(d, drawn) : null
  if (left !== null && icon !== null && differ(left, icon))
    faults.push(['title', `starts at ${left}, and the icon under it at ${icon}`])
  if (left !== null && !isStart(left, lines) && !isUnderLabel(d, drawn) && !isAfterArrow(d, drawn, lines))
    faults.push(['text', `starts at ${left}`])
  if (right !== null && right < EDGE + MARK_W && !isEnd(right, lines)) faults.push(['text', `ends at ${right}`])

  return faults
}

function paddingFaults(b: Boxed): string[][] {
  const [left, right] = [insetOf(b.node, 'left'), insetOf(b.node, 'right')]
  const isEndKnown = b.left !== null && b.right !== null && b.content.some(d => d.right !== null)
  const isUneven = !isEndKnown && !holdsNothing(b.node) && differ(left, right)

  return isUneven ? [['padding', `${left} left, ${right} right`]] : []
}

export function faultsOn(root: Painted, lines = PAGE_LINES): Fault[] {
  const [, ...drawn] = edgesOf(root, LINE_HEIGHT)
  const named = (d: Drawn, faults: string[][]): Fault[] =>
    faults.map(([rule = '', says = '']) => ({ rule, says, box: nameOf(d) }))
  const boxes = drawn
    .filter(d => isBox(d.node))
    .map(d => ({ ...d, content: contentOf(d, drawn) }))
    .filter(b => b.content.length > 0)
  const texts = drawn.filter(({ node }) => hasWords(node) && !boxes.some(b => isBordered(b.node) && isIn(node, b.node)))

  return [
    ...drawn.filter(d => isBox(d.node)).flatMap(b => named(b, [...cornerFaults(b, drawn), ...flushFaults(b, drawn)])),
    ...texts.flatMap(d => named(d, textFaults(d, drawn, lines))),
    ...boxes.flatMap(b => {
      const [holder = null] = drawn.filter(o => isAround(o, b)).sort((x, y) => (y.left ?? 0) - (x.left ?? 0))

      return named(b, [
        ...namedCornerFaults(b, drawn, lines),
        ...paddingFaults(b),
        ...insideFaults(b, lines),
        ...besideFaults(b, holder),
        ...lineFaults(b, lines),
      ])
    }),
  ]
}
