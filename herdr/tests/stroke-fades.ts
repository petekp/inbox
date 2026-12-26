import type { Painted } from './gpui-stand-in'
import type { Box } from './layout'

const { eased } = await import('../../core/view/easing')

export const STROKE = /^(stroke |space path |space column )/

type Fade = { shown: number; from: number; target: number; elapsed: number; duration: number; isEasedIn: boolean }

const isRunning = (s: Fade): boolean => s.elapsed < s.duration && s.from !== s.target

export type StrokeShown = { at: number; id: string; opacity: number }

/** A draw that sets a stroke, drawn last as `was`, to `to` with no transition, while it shows `from`. */
export type StrokeSnap = { node: Painted; was: Painted; from: number; to: number; isFading: boolean }

/** The change of a connector's opacity in one draw that a person sees as a jump. */
export const JUMP_OPACITY = 0.3

/** The id of the content of the block a node is drawn in, which fades as the block enters or leaves. */
export function drawingOf(n: Painted): string {
  for (let up: Painted | null = n; up; up = up.parent) if (up.id?.startsWith('box ')) return `drawing ${up.id.slice(4)}`
  return ''
}

/**
 * What the row an arm leads to shows, from `drawings`, when `snap` brings the arm back more than `JUMP_OPACITY` above
 * it, or null. An arm leads to the row it is drawn in, so it shows only while that row shows.
 */
export function armReturnOf(snap: StrokeSnap, drawings: StrokeFades): number | null {
  if (!/^stroke \S+ arm /.test(snap.node.id ?? '')) return null
  const row = drawings.of(drawingOf(snap.node))
  const isReturn = row !== null && snap.to - snap.from > JUMP_OPACITY && snap.to - row.shown > JUMP_OPACITY

  return isReturn ? row.shown : null
}

/** The fades of the elements whose id matches `ids`, by default the tree's strokes. */
export class StrokeFades {
  private states = new Map<string, Fade>()
  private nodes = new Map<string, Painted>()

  constructor(private ids = STROKE) {}

  /** What the element `id` shows, and whether its fade still runs, or null when the last draw did not have it. */
  of(id: string): { shown: number; isFading: boolean } | null {
    const s = this.states.get(id)

    return s ? { shown: s.shown, isFading: isRunning(s) } : null
  }

  declare(root: Painted): StrokeSnap[] {
    const snaps: StrokeSnap[] = []
    const seen = new Set<string>()
    const walk = (n: Painted) => {
      if (n.id !== null && this.ids.test(n.id)) {
        seen.add(n.id)
        const was = this.nodes.get(n.id)
        this.nodes.set(n.id, n)
        const to = n.style.opacity ?? 1
        const duration = n.transitions.get('opacity') ?? 0
        const isEasedIn = n.easeIns.has('opacity')
        const state = this.states.get(n.id)
        if (was && state && duration === 0 && to !== state.shown)
          snaps.push({ node: n, was, from: state.shown, to, isFading: isRunning(state) })
        if (!state || duration === 0)
          this.states.set(n.id, { shown: to, from: to, target: to, elapsed: duration, duration, isEasedIn })
        else if (to !== state.target)
          this.states.set(n.id, { shown: state.shown, from: state.shown, target: to, elapsed: 0, duration, isEasedIn })
      }
      n.kids.forEach(walk)
    }
    walk(root)
    for (const id of [...this.states.keys()]) if (!seen.has(id)) this.states.delete(id)
    for (const id of [...this.nodes.keys()]) if (!seen.has(id)) this.nodes.delete(id)

    return snaps
  }

  shownIn(placed: Map<Painted, Box>, at: number): StrokeShown[] {
    return [...this.states].flatMap(([id, s]) => {
      const node = this.nodes.get(id)
      const box = node?.parent ? placed.get(node.parent) : undefined
      if (!node || !box) return []
      const top = Number(node.style.top ?? 0)
      const height =
        node.style.h === undefined ? box.height - top - Number(node.style.bottom ?? 0) : Number(node.style.h)

      return height > 0 ? [{ at, id, opacity: s.shown }] : []
    })
  }

  step(ms: number) {
    for (const s of this.states.values()) {
      s.elapsed = Math.min(s.duration, s.elapsed + ms)
      const done = s.duration > 0 ? s.elapsed / s.duration : 1
      s.shown = s.from + (s.target - s.from) * eased(done, s.isEasedIn)
    }
  }
}
