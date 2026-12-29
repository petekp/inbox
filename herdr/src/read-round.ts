import type { ScopeContext } from './scope-context'

/** The longest a change waits for the rest of its round. */
const ROUND_WAIT_MS = 500

/** One round of reads, which draws what its sessions changed once: as it ends, or `ROUND_WAIT_MS` after the first change. */
export class ReadRound {
  private isDue = false
  private isWaiting = false

  constructor(private readonly cx: Pick<ScopeContext, 'notify' | 'timer'>) {}

  changed(): void {
    this.isDue = true
    if (this.isWaiting) return
    this.isWaiting = true
    this.cx.timer.after(ROUND_WAIT_MS, later => this.draw(later))
  }

  /** Draws the changes no draw was asked for yet. */
  draw(cx: Pick<ScopeContext, 'notify'> = this.cx): void {
    this.isWaiting = false
    if (!this.isDue) return
    this.isDue = false
    cx.notify()
  }
}
