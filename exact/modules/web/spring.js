/** One spring per number of `x`, moved by `draw` once a frame. It keeps its speed when it gets a new target. */
export class Spring {
  constructor(x, draw, { stiffness = 320, damping = 34, rest = 0.4 } = {}) {
    Object.assign(this, { x: [...x], v: x.map(() => 0), to: [...x], draw, stiffness, damping, rest })
    this.frame = 0
    this.ended = null
  }

  /** Moves to `to`, from `v` when the finger gives a speed, in units a second. */
  go(to, { v, stiffness, damping, pull, ended } = {}) {
    this.to = [...to]
    if (v) this.v = [...v]
    if (stiffness) this.stiffness = stiffness
    if (damping) this.damping = damping
    this.pull = pull ?? []
    this.ended = ended ?? null
    if (this.frame) return
    this.last = performance.now()
    this.frame = requestAnimationFrame(now => this.#tick(now))
  }

  set(x) {
    this.stop()
    this.x = [...x]
    this.v = x.map(() => 0)
    this.draw(this.x)
  }

  stop() {
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.ended = null
  }

  get isMoving() {
    return this.frame !== 0
  }

  #tick(now) {
    const passed = Math.min(0.064, Math.max(0.001, (now - this.last) / 1000))
    this.last = now
    const steps = Math.ceil(passed / 0.002)
    const dt = passed / steps
    let isStill = true
    for (let i = 0; i < this.x.length; i++) {
      const pull = this.pull[i] ?? 1
      for (let s = 0; s < steps; s++) {
        this.v[i] +=
          (this.stiffness * pull * (this.to[i] - this.x[i]) - this.damping * Math.sqrt(pull) * this.v[i]) * dt
        this.x[i] += this.v[i] * dt
      }
      const isNear = Math.abs(this.to[i] - this.x[i]) < this.rest && Math.abs(this.v[i]) < this.rest * 20
      if (!isNear) isStill = false
    }
    if (isStill) this.x = [...this.to]
    this.draw(this.x)
    if (!isStill) {
      this.frame = requestAnimationFrame(next => this.#tick(next))
      return
    }
    this.frame = 0
    this.v = this.v.map(() => 0)
    this.ended?.()
  }
}

export const isReduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
