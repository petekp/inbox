import type { Painted } from './gpui-stand-in'
import { layout } from './layout'

type Edges = { left: number | null; right: number | null; top: number | null; bottom: number | null }
export type Drawn = Edges & { node: Painted; nested: number; inner: Edges }

const flowOf = (n: Painted) => n.kids.filter(k => !k.style.isAbsolute)
const known = (n: Painted): number | null => n.style.w ?? n.box.size ?? null
const grows = (n: Painted) => n.style.isGrowing === true || n.box.isFull

const hasPress = (n: Painted): boolean => n.box.pressStyles.length > 0 || n.kids.some(hasPress)

export function edgesOf(root: Painted, line: number): Drawn[] {
  const out: Drawn[] = []
  const tops = new Map<Painted, { top: number; height: number }>()
  const measure = (n: Painted, from: number) => {
    for (const [k, b] of layout(n, () => undefined, line, undefined, true).placed)
      tops.set(k, { top: b.top + from, height: b.height })
  }
  measure(root, 0)
  const drop = (n: Painted, by: number) => {
    const at = tops.get(n)
    if (at) tops.set(n, { ...at, top: at.top + by })
    n.kids.forEach(k => drop(k, by))
  }
  const place = (
    n: Painted,
    left: number | null,
    right: number | null,
    nested: number,
    top: number | null,
    bottom: number | null,
    isHugging: boolean,
  ) => {
    if (n.style.opacity === 0 || n.box.isHidden || n.style.h === 0) return
    const own = tops.get(n)
    const y0 = own ? own.top : top
    const y1 = own ? own.top + own.height : bottom
    const { borders } = n.box
    const inLeft = left === null ? null : left + borders.left
    const inRight = right === null ? null : right + borders.right
    const cl = inLeft === null ? null : inLeft + (n.style.pl ?? 0)
    const cr = inRight === null ? null : inRight + (n.style.pr ?? 0)
    const inTop = y0 === null ? null : y0 + borders.top + (n.style.pt ?? 0)
    const inBottom = y1 === null ? null : y1 - borders.bottom - (n.style.pb ?? 0)
    out.push({
      node: n,
      left,
      right,
      top: y0,
      bottom: y1,
      nested,
      inner: { left: cl, right: cr, top: inTop, bottom: inBottom },
    })
    const put = (k: Painted, l: number | null, r: number | null, isHugged: boolean) => {
      const shift = k.style.left ?? 0
      const x0 = l === null ? null : l + (k.style.ml ?? 0) + shift
      const x1 = r === null ? null : r + (k.style.mr ?? 0) - shift
      place(k, x0, x1, nested + shift, y0, y1, isHugged)
    }
    for (const k of n.kids) {
      if (!k.style.isAbsolute) continue
      const l = k.box.left === undefined || inLeft === null ? null : inLeft + k.box.left
      const right = k.box.right ?? (k.box.isFull && k.box.left !== undefined ? -k.box.left : undefined)
      const r = right === undefined || inRight === null ? null : inRight + right
      const isSpanning = k.box.isSpanning.top && k.box.isSpanning.bottom
      const from = (y0 ?? 0) + (k.style.top ?? 0)
      if (flowOf(k).length > 0 || k.text !== null) measure(k, from)
      const at =
        isSpanning && y0 !== null && y1 !== null ? [y0 + (k.style.top ?? 0), y1 - (k.style.bottom ?? 0)] : [null, null]
      place(k, l, r, nested, at[0] ?? null, at[1] ?? null, false)
    }
    const flow = flowOf(n)
    if (n.flow === 'column') {
      for (const k of flow) {
        const isShrunk = (n.box.isStartAligned || n.box.isCenterAligned) && !k.box.isFull
        put(k, n.box.isCenterAligned && !k.box.isFull ? null : cl, isShrunk ? null : cr, isHugging && flow.length === 1)
      }
      return
    }
    const gap = n.style.gap ?? 0
    const taken = flow.reduce((sum, k) => sum + (known(k) ?? NaN), gap * (flow.length - 1))
    const isFilled = flow.some(grows) || taken === n.style.w
    const lefts: (number | null)[] = []
    let x: number | null = n.box.isEndAligned || n.style.isCentered || n.text !== null ? null : cl
    for (const k of flow) {
      const mayStartLine = n.style.isWrapping === true && !n.style.isCentered && !n.box.isEndAligned && hasPress(k)
      lefts.push(mayStartLine ? cl : x)
      const w = known(k)
      x = x === null || w === null || n.style.isWrapping ? null : x + (k.style.ml ?? 0) + w + (k.style.mr ?? 0) + gap
    }
    const rights: (number | null)[] = []
    let r: number | null = isHugging || isFilled || n.box.isEndAligned ? cr : null
    for (const k of [...flow].reverse()) {
      rights.unshift(r)
      const w = known(k)
      r = r === null || w === null ? null : r + (k.style.ml ?? 0) + w + (k.style.mr ?? 0) + gap
    }
    if (n.box.isCenterAligned && own)
      for (const k of flow) {
        const at = tops.get(k)
        const room = own.height - (n.style.pt ?? 0) - (n.style.pb ?? 0) - borders.top - borders.bottom
        if (at) drop(k, own.top + borders.top + (n.style.pt ?? 0) + (room - at.height) / 2 - at.top)
      }
    flow.forEach((k, i) => put(k, lefts[i] ?? null, rights[i] ?? null, !grows(k)))
  }
  place(root, 0, 0, 0, null, null, false)

  return out
}
