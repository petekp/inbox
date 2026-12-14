import { SHOWN_OPACITY } from './frame-grid'
import type { Painted } from './gpui-stand-in'

type Start = { x: number; text: string; opacity: number }

const textOf = (n: Painted): string => n.label ?? (n.text ?? '') + n.kids.map(textOf).join('')

const ownOffsetOf = (n: Painted): number =>
  (n.style.ml ?? 0) + (n.style.pl ?? 0) + (n.springs.has('left') ? 0 : (n.style.left ?? 0))

function startsOf(tree: Painted, opacityOf: (n: Painted) => number): Map<string, Start> {
  const starts = new Map<string, Start>()
  const walk = (n: Painted, parentX: number) => {
    if (n.style.isAbsolute) return
    const x = parentX + ownOffsetOf(n)
    const text = textOf(n)
    if (n.id !== null && text !== '') starts.set(n.id, { x, text, opacity: opacityOf(n) })
    n.kids.forEach(k => walk(k, x))
  }
  walk(tree, 0)

  return starts
}

export class SideJumps {
  private last = new Map<string, Start>()

  forget() {
    this.last = new Map()
  }

  drew(
    tree: Painted,
    opacityOf: (n: Painted) => number,
    isChecked: boolean,
    isSkipped: (id: string) => boolean,
    now: number,
  ) {
    const was = this.last
    this.last = startsOf(tree, opacityOf)
    if (!isChecked) return
    const jumps = [...this.last].flatMap(([id, to]) => {
      const from = was.get(id)
      const isSame = from !== undefined && from.text === to.text
      const isShown = from !== undefined && Math.min(from.opacity, to.opacity) >= SHOWN_OPACITY
      if (!from || !isSame || !isShown || isSkipped(id) || Math.abs(to.x - from.x) < 0.5) return []

      return [`${id} moved from x ${from.x} to ${to.x} at ${now}, shown at ${to.opacity.toFixed(2)}`]
    })
    if (jumps.length > 0) throw new Error(`text jumped sideways with nothing to glide it:\n${jumps.join('\n')}`)
  }
}
