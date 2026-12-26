import type { Run } from '../../core/domain/gh'
import { ReadGate, type ReadContext } from './reads'

const READ = ['defaults', 'read', 'com.apple.universalaccess', 'reduceMotion']
const READ_MS = 5_000
/** The exit codes of `defaults read` once it ran: 0 with a value, and 1 for a setting that was never set. */
const READ_CODE = 0
const UNSET_CODE = 1

/**
 * Whether the person asked macOS to reduce motion. Herdr gives a mod no such setting, so the look reads macOS's own. It
 * is false until the first answer, and for a setting that was never set. A read that fails keeps the last answer.
 */
export class ReducedMotion {
  isOn = false
  /** Whether Herdr's window had focus at the last check, or null before the first. */
  private wasActive: boolean | null = null
  private readonly reads = new ReadGate()

  constructor(
    private readonly run: Run,
    private readonly herdr: { window(): { active: boolean } | null },
  ) {}

  /** Reads the setting at the first check, and each time Herdr's window gets focus back, since it changes in another app. */
  check<C>(cx: ReadContext<C>): void {
    const isActive = this.herdr.window()?.active === true
    const isDue = this.wasActive === null || (isActive && !this.wasActive)
    this.wasActive = isActive
    if (!isDue) return
    this.reads.run('reduced motion', true, cx, async () => {
      const { code, stdout } = await this.run(READ, { cwd: '/', timeoutMs: READ_MS })
      if (code === READ_CODE) this.isOn = stdout.trim() === '1'
      else if (code === UNSET_CODE) this.isOn = false
    })
  }
}
