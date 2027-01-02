import type { Painted } from './gpui-stand-in'

const WRAP_AT = 40
const CHAR_PX = 7

export type Box = { top: number; height: number }

export const linesOf = (n: Painted, width?: number): number => {
  const chars = width === undefined ? WRAP_AT : Math.max(1, Math.floor(width / CHAR_PX))

  return n.style.isTruncated ? 1 : Math.max(1, Math.ceil((n.text ?? '').length / chars))
}

const sidesOf = (n: Painted): number => (n.style.pl ?? 0) + (n.style.pr ?? 0) + (n.style.ml ?? 0) + (n.style.mr ?? 0)

const naturalWidthOf = (n: Painted): number => {
  const flow = n.kids.filter(k => !k.style.isAbsolute)
  const gaps = (n.style.gap ?? 0) * Math.max(0, flow.length - 1)
  const inner =
    flow.length === 0
      ? (n.text ?? '').length * CHAR_PX
      : n.flow === 'row'
        ? flow.reduce((sum, k) => sum + naturalWidthOf(k), gaps)
        : Math.max(...flow.map(naturalWidthOf))

  return n.style.w ?? inner + sidesOf(n)
}

const wrappedLinesOf = (flow: Painted[], room: number, gap: number): Painted[][] => {
  const lines: Painted[][] = []
  let used = Infinity
  for (const k of flow) {
    const w = Math.min(naturalWidthOf(k), room)
    const last = lines.at(-1)
    if (last && used + gap + w <= room) {
      last.push(k)
      used += gap + w
    } else {
      lines.push([k])
      used = w
    }
  }

  return lines
}

export function layout(
  root: Painted,
  shown: (id: string) => number | undefined,
  line = 0,
  width?: number,
  countsBorders = false,
) {
  const boxes = new Map<string, Box>()
  const placed = new Map<Painted, Box>()
  const sized: { node: Painted; height: number }[] = []
  const floating: { node: Painted; height: number }[] = []
  const over: { node: Painted; height: number }[] = []
  const fits: { id: string | null; height: number; content: number }[] = []
  const spanOf = (k: Painted, top: number, line: number, isOver: boolean, w?: number): number => {
    const mt = k.style.mt ?? 0

    return mt + place(k, top + mt, line, isOver, w) + (k.style.mb ?? 0)
  }
  const place = (n: Painted, top: number, line: number, isOver = false, w?: number): number => {
    const lh = n.style.line ?? line
    const [lineAbove, lineBelow] = countsBorders ? [n.box.borders.top, n.box.borders.bottom] : [0, 0]
    const pt = (n.style.pt ?? 0) + lineAbove
    const own = n.style.w ?? w
    const room = own === undefined ? undefined : Math.max(0, own - sidesOf(n))
    const flow = n.kids.filter(k => !k.style.isAbsolute)
    for (const k of n.kids) {
      if (!k.style.isAbsolute) continue
      if (k.onSize && k.text !== null && !isOver) floating.push({ node: k, height: (k.style.line ?? lh) * linesOf(k) })
      if (typeof k.style.top === 'number' && k.style.h === undefined) place(k, top + k.style.top, lh, true, room)
    }
    let content = 0
    if (flow.length === 0 && (n.text !== null || n.field !== null)) content = lh * linesOf(n, room)
    else if (n.flow === 'row' && n.style.isWrapping && room !== undefined) {
      const gap = n.style.gap ?? 0
      let y = top + pt
      wrappedLinesOf(flow, room, gap).forEach((kids, i) => {
        y += i > 0 ? gap : 0
        y += Math.max(...kids.map(k => spanOf(k, y, lh, isOver, Math.min(naturalWidthOf(k), room))))
      })
      content = y - top - pt
    } else if (n.flow === 'row')
      for (const k of flow) content = Math.max(content, spanOf(k, top + pt, lh, isOver, room))
    else {
      let y = top + pt
      flow.forEach((k, i) => {
        y += i > 0 ? (n.style.gap ?? 0) : 0
        y += spanOf(k, y, lh, isOver, room)
      })
      content = y - top - pt
    }
    const sprung = n.id !== null && n.springs.has('height') ? shown(n.id) : undefined
    const natural = pt + content + (n.style.pb ?? 0) + lineBelow
    const height = sprung ?? n.style.h ?? Math.max(n.style.minH ?? 0, Math.min(natural, n.style.maxH ?? Infinity))
    const isSet = sprung !== undefined || n.style.h !== undefined || n.style.maxH !== undefined
    placed.set(n, { top, height })
    if (isOver) {
      if (n.onSize && n.text === null) over.push({ node: n, height })
      return height
    }
    if (n.style.isClipped && isSet) fits.push({ id: n.id, height, content: natural })
    sized.push({ node: n, height })
    if (n.id !== null) boxes.set(n.id, { top, height })

    return height
  }
  place(root, 0, line, false, width)

  return { boxes, sized, floating, over, placed, fits }
}
