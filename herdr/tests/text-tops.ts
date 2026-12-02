import type { Painted } from './gpui-stand-in'
import type { Box } from './layout'

const blockOf = (n: Painted): string => {
  for (let up: Painted | null = n; up; up = up.parent) if (up.id?.startsWith('box ')) return up.id.slice(4)
  return ''
}

/** The texts a frame draws, each keyed by its nearest named element, its words and how many came before it with both. */
function keyed(placed: Map<Painted, Box>): Map<string, { node: Painted; top: number }> {
  const keys = new Map<string, { node: Painted; top: number }>()
  for (const [node, box] of placed) {
    if (node.text === null || node.text.trim() === '') continue
    let named = node.parent
    while (named && named.id === null) named = named.parent
    const key = `${named?.id ?? ''} | ${node.text}`
    let n = 0
    while (keys.has(`${key} #${n}`)) n++
    keys.set(`${key} #${n}`, { node, top: box.top })
  }

  return keys
}

/** Where each text drew in the last frame, so a frame can tell which texts moved off their springs. */
export class TextTops {
  private last = new Map<string, number>()

  /**
   * The brightest opacity, by block, of a text that moved off its spring in this frame: laid out with every spring
   * where the last frame drew it (`still`), it is not where it drew then. A text in an element that slides, or one
   * `isLeftOut` names, as a block that moved, is left out.
   */
  movedOff(still: Map<Painted, Box>, opacityOf: (n: Painted) => number, isLeftOut: (id: string) => boolean) {
    const moved = new Map<string, number>()
    for (const [key, { node, top }] of keyed(still)) {
      const was = this.last.get(key)
      if (was === undefined || Math.abs(top - was) < 0.5) continue
      let up: Painted | null = node
      while (up && !up.transitions.has('top') && !(up.id !== null && isLeftOut(up.id))) up = up.parent
      if (up) continue
      const block = blockOf(node)
      moved.set(block, Math.max(moved.get(block) ?? 0, opacityOf(node)))
    }

    return moved
  }

  keep(placed: Map<Painted, Box>) {
    this.last = new Map([...keyed(placed)].map(([key, { top }]) => [key, top]))
  }
}
