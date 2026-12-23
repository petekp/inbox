import type { Run } from '../../core/domain/gh'
import { ReadGate, type ReadContext } from './reads'

const READ = ['defaults', 'read', 'com.apple.universalaccess', 'reduceMotion']
const READ_MS = 5_000

/**
 * Whether the person asked macOS to reduce motion. Herdr gives a mod no such setting, so the look reads macOS's own. It
 * reads false until its first answer, and where the setting can't be read or was never set.
 */
export class ReducedMotion {
  isOn = false
  /** Whether Herdr's window had focus at the last check, or null before the first. */
  private wasActive: boolean | null = null
  private readonly reads = new ReadGate()

  constructor(private readonly run: Run) {}

  /** Reads the setting at the first check, and each time Herdr's window gets focus back, since it changes in another app. */
  check<C>(isActive: boolean, cx: ReadContext<C>): void {
    const isDue = this.wasActive === null || (isActive && !this.wasActive)
    this.wasActive = isActive
    if (!isDue) return
    this.reads.run('reduced motion', true, cx, async () => {
      const { code, stdout } = await this.run(READ, { cwd: '/', timeoutMs: READ_MS })
      this.isOn = code === 0 && stdout.trim() === '1'
    })
  }
}
