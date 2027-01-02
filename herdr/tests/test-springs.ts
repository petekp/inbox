import { FRAME_MS, springStep } from '../../core/view/springs'
import type { Painted } from './gpui-stand-in'

type Config = NonNullable<Parameters<typeof springStep>[3]>
type Spring = { x: number; v: number; target: number | undefined; config: Config }

export class Springs {
  states = new Map<string, Spring>()

  constructor(private readonly side: 'height' | 'top' = 'height') {}

  declare(root: Painted) {
    const seen = new Set<string>()
    const walk = (n: Painted) => {
      const config = n.springs.get(this.side)
      if (n.id !== null && config) {
        seen.add(n.id)
        const h = this.side === 'top' ? n.style.top : n.style.h
        const state = this.states.get(n.id)
        if (h === undefined) this.states.set(n.id, { x: NaN, v: 0, target: undefined, config })
        else if (!state || state.target === undefined) this.states.set(n.id, { x: h, v: 0, target: h, config })
        else Object.assign(state, { target: h, config })
      }
      n.kids.forEach(walk)
    }
    walk(root)
    for (const id of [...this.states.keys()]) if (!seen.has(id)) this.states.delete(id)
  }

  isResting(id: string): boolean {
    const s = this.states.get(id)

    return s === undefined || s.target === undefined || (Math.abs(s.x - s.target) < 0.5 && Math.abs(s.v) < 0.5)
  }

  shown(): Map<string, number> {
    return new Map([...this.states].flatMap(([id, s]) => (Number.isNaN(s.x) ? [] : [[id, s.x] as const])))
  }

  step(ms: number) {
    for (const s of this.states.values()) {
      if (s.target === undefined) continue
      const landsInFrame = s.config.response < FRAME_MS
      const next = landsInFrame ? { x: s.target, v: 0 } : springStep({ x: s.x, v: s.v }, s.target, ms, s.config)
      s.x = next.x
      s.v = next.v
    }
  }
}
