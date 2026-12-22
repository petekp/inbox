import type { Painted } from './gpui-stand-in'
import type { Box } from './layout'

const blockOf = (n: Painted): string => {
  for (let up: Painted | null = n; up; up = up.parent) if (up.id?.startsWith('box ')) return up.id.slice(4)
  return ''
}

type Keyed = { node: Painted; named: string; top: number }

/**
 * The texts a frame draws, each keyed by its block, so a moved block's copy keeps texts of its own, its nearest named
 * element, its words and how many came before it with all three.
 */
function keyed(placed: Map<Painted, Box>): Map<string, Keyed> {
  const keys = new Map<string, Keyed>()
  for (const [node, box] of placed) {
    if (node.text === null || node.text.trim() === '') continue
    let named = node.parent
    while (named && named.id === null) named = named.parent
    const key = `${blockOf(node)} | ${named?.id ?? ''} | ${node.text}`
    let n = 0
    while (keys.has(`${key} #${n}`)) n++
    keys.set(`${key} #${n}`, { node, named: named?.id ?? '', top: box.top })
  }

  return keys
}

/** A text that moved `by` px off its spring in a frame, named by its words and its nearest named element, at `opacity`. */
type TextMove = { block: string; id: string; by: number; opacity: number }

/** Where each text drew in the last frame, so a frame can tell which texts moved off their springs. */
export class TextTops {
  private last = new Map<string, number>()

  /**
   * The texts that moved off their springs in this frame: laid out with every spring where the last frame drew it
   * (`still`), each is not where it drew then. A text in an element that slides, or one `isLeftOut` names, as a block
   * that moved, is left out.
   */
  movedOff(still: Map<Painted, Box>, opacityOf: (n: Painted) => number, isLeftOut: (id: string) => boolean) {
    const moved: TextMove[] = []
    for (const [key, { node, named, top }] of keyed(still)) {
      const was = this.last.get(key)
      if (was === undefined || Math.abs(top - was) < 0.5) continue
      let up: Painted | null = node
      while (up && !up.transitions.has('top') && !(up.id !== null && isLeftOut(up.id))) up = up.parent
      if (up) continue
      moved.push({
        block: blockOf(node),
        id: `"${node.text}" in ${named}`,
        by: Math.abs(top - was),
        opacity: opacityOf(node),
      })
    }

    return moved
  }

  keep(placed: Map<Painted, Box>) {
    this.last = new Map([...keyed(placed)].map(([key, { top }]) => [key, top]))
  }
}
