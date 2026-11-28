import { codexOnSharedDaemon } from '../../core/remote/codex-daemon'
import type { ForegroundProcess } from '../../core/remote/codex-daemon'
import type { Run } from '../../core/domain/gh'

/** How long after a no the look asks again, and how many times. A CLI starts the daemon a moment after it starts. */
const ASK_AGAIN_MS = 2_000
const ASKS = 3

/** The parts of the look's context the answers use. */
type AskContext = {
  spawn(body: (cx: AskContext) => unknown): unknown
  timer: { after(ms: number, fn: (cx: AskContext) => void): unknown }
  notify(): void
}

type Answer = { isOn: boolean; asks: number; at: number }

/**
 * Whether each Codex CLI the look follows runs on the shared daemon, by its pid. The first draw reads no, and the look
 * draws again when the answer turns yes. A yes holds for the CLI's life.
 */
export class CodexDaemonAnswers {
  private answers = new Map<number, Answer>()
  private asking = new Set<number>()

  constructor(private run: Run) {}

  isOn(cli: ForegroundProcess, now: number, cx: AskContext): boolean {
    const last = this.answers.get(cli.pid)
    const isDue = last === undefined || (!last.isOn && last.asks < ASKS && now - last.at >= ASK_AGAIN_MS)
    if (isDue && !this.asking.has(cli.pid)) this.ask(cli, last?.asks ?? 0, cx)

    return last?.isOn ?? false
  }

  private ask(cli: ForegroundProcess, asks: number, cx: AskContext): void {
    this.asking.add(cli.pid)
    cx.spawn(async cx => {
      const isOn = await codexOnSharedDaemon(cli, this.run)
      this.asking.delete(cli.pid)
      this.answers.set(cli.pid, { isOn, asks: asks + 1, at: Date.now() })
      if (isOn) cx.notify()
      else if (asks + 1 < ASKS) cx.timer.after(ASK_AGAIN_MS, cx => cx.notify())
    })
  }
}
