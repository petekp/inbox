import { eased } from '../../core/view/easing'
import { fadesOn } from './fade-boxes'
import type { Painted } from './gpui-stand-in'

type Fade = {
  shown: number
  from: number
  target: number
  elapsed: number
  duration: number
  delay: number
  isEasedIn: boolean
}

const retargetedFrom = (s: Fade): number => {
  const sinceDeclared = Math.max(0, s.elapsed + s.delay)
  const done = s.duration > 0 ? Math.min(1, sinceDeclared / s.duration) : 1

  return s.from + (s.target - s.from) * eased(done, s.isEasedIn)
}

/** The opacity of the content of each block's box that fades. A change of the declared opacity starts an eased fade. */
export class Fades {
  states = new Map<string, Fade>()

  declare(root: Painted) {
    const seen = new Set<string>()
    const walk = (n: Painted, box: string | null) => {
      const inBox = fadesOn(n.id) ? (n.id ?? null) : box
      const duration = n.transitions.get('opacity')
      if (inBox !== null && duration !== undefined && n.style.opacity !== undefined && !n.style.isAbsolute) {
        seen.add(inBox)
        const state = this.states.get(inBox)
        const to = n.style.opacity
        const delay = n.delays.get('opacity') ?? 0
        const isEasedIn = n.easeIns.has('opacity')
        const at = { shown: to, from: to, target: to, duration, delay: 0, isEasedIn }
        if (!state) this.states.set(inBox, { ...at, elapsed: duration })
        else if (to !== state.target && duration === 0 && delay === 0) this.states.set(inBox, { ...at, elapsed: 0 })
        else if (to !== state.target)
          this.states.set(inBox, {
            shown: state.shown,
            from: retargetedFrom(state),
            target: to,
            elapsed: -delay,
            duration,
            delay,
            isEasedIn,
          })
        return n.kids.forEach(k => walk(k, null))
      }
      n.kids.forEach(k => walk(k, inBox))
    }
    walk(root, null)
    for (const id of [...this.states.keys()]) if (!seen.has(id)) this.states.delete(id)
  }

  opacityOf(n: Painted): number {
    let opacity = 1
    for (let up: Painted | null = n; up; up = up.parent)
      if (fadesOn(up.id)) opacity *= this.states.get(up.id ?? '')?.shown ?? up.style.opacity ?? 1
    return opacity
  }

  step(ms: number) {
    for (const s of this.states.values()) {
      s.elapsed = Math.min(s.duration, s.elapsed + ms)
      const done = s.duration > 0 ? Math.max(0, s.elapsed) / s.duration : s.elapsed >= 0 ? 1 : 0
      s.shown = s.from + (s.target - s.from) * eased(done, s.isEasedIn)
    }
  }
}
