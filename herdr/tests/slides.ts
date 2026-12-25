import { eased } from '../../core/view/easing'
import type { Painted } from './gpui-stand-in'

type Slide = { shown: number; from: number; target: number; elapsed: number; duration: number }

const nameOf = (n: Painted): string | null => (n.transitions.has('top') ? n.id : null)

export class Slides {
  private states = new Map<string, Slide>()

  declare(root: Painted) {
    const seen = new Set<string>()
    const walk = (n: Painted) => {
      const name = nameOf(n)
      if (name !== null) {
        seen.add(name)
        const state = this.states.get(name)
        const to = Number(n.style.top ?? 0)
        const duration = n.transitions.get('top') ?? 0
        const delay = n.delays.get('top') ?? 0
        if (!state || (to !== state.target && duration === 0 && delay === 0))
          this.states.set(name, { shown: to, from: to, target: to, elapsed: 0, duration: 0 })
        else if (to !== state.target)
          this.states.set(name, { shown: state.shown, from: state.shown, target: to, elapsed: -delay, duration })
      }
      n.kids.forEach(walk)
    }
    walk(root)
    for (const name of [...this.states.keys()]) if (!seen.has(name)) this.states.delete(name)
  }

  offsetOf(n: Painted): number {
    let offset = 0
    for (let up: Painted | null = n; up; up = up.parent) offset += this.states.get(nameOf(up) ?? '')?.shown ?? 0

    return offset
  }

  step(ms: number) {
    for (const s of this.states.values()) {
      s.elapsed = Math.min(s.duration, s.elapsed + ms)
      const done = s.duration > 0 ? Math.max(0, s.elapsed) / s.duration : s.elapsed >= 0 ? 1 : 0
      s.shown = s.from + (s.target - s.from) * eased(done)
    }
  }
}
