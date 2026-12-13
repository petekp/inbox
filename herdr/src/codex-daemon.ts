import { codexOnSharedDaemon } from '../../core/remote/codex-daemon'
import type { ForegroundProcess } from '../../core/remote/codex-daemon'
import type { Run } from '../../core/domain/gh'
import { ReadGate } from './reads'

/**
 * How long after the first no the look asks again, doubling each time, and how many times it asks. A CLI can take
 * tens of seconds to start the daemon, so the asks span about a minute.
 */
const FIRST_WAIT_MS = 2_000
const ASKS = 6

const waitAfter = (asks: number) => FIRST_WAIT_MS * 2 ** (asks - 1)

/** The parts of the look's context the answers use. */
type AskContext = {
  spawn(body: (cx: AskContext) => unknown): unknown
  timer: { after(ms: number, fn: (cx: AskContext) => void): unknown }
  notify(): void
}

type Answer = { isOn: boolean; asks: number; at: number }

const keyOf = (cli: ForegroundProcess) => [cli.pid, ...cli.argv].join('\0')

/**
 * Whether each Codex CLI the look follows runs on the shared daemon, by its pid and arguments, so a reused pid asks
 * again. Each reads null until its first answer, and the look draws again when an answer arrives or turns yes. A yes
 * holds for the CLI's life. An ask Herdr refuses to start or to run gives no answer, and the next draw asks again.
 */
export class CodexDaemonAnswers {
  private answers = new Map<string, Answer>()
  private asking = new ReadGate()

  constructor(private run: Run) {}

  isOn(cli: ForegroundProcess, now: number, cx: AskContext): boolean | null {
    const key = keyOf(cli)
    const last = this.answers.get(key)
    const isDue = last === undefined || (!last.isOn && last.asks < ASKS && now - last.at >= waitAfter(last.asks))
    if (isDue) this.ask(cli, key, last?.asks ?? 0, now, cx)

    return last?.isOn ?? null
  }

  private ask(cli: ForegroundProcess, key: string, asks: number, now: number, cx: AskContext): void {
    const lease = this.asking.ask(key, false, now)
    if (lease === null) return
    try {
      cx.spawn(async cx => {
        try {
          const isOn = await codexOnSharedDaemon(cli, this.run)
          const answer = { isOn, asks: asks + 1, at: Date.now() }
          this.answers.set(key, answer)
          if (isOn || answer.asks === 1) cx.notify()
          if (!isOn && answer.asks < ASKS) cx.timer.after(waitAfter(answer.asks), cx => cx.notify())
        } finally {
          this.asking.release(lease)
        }
      })
    } catch {
      this.asking.release(lease)
    }
  }
}
