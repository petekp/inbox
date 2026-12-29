import { markArrived } from '../../core/runtime/remote-command-state'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import type { UpdateHost } from '../../core/runtime/session-host'
import { withTextArrived } from '../../core/runtime/message-moves'
import type { AgyState } from './state'
import { unwrapUserInput } from './transcript'
import type { TranscriptStep } from './transcript'
import { readTranscriptSteps } from './transcript-file'

/** How long a message sits in the transcript before the transcript, not the first hook of its turn, settles it. */
const HOOK_WAIT_MS = 10_000
const TRANSCRIPT_TAIL_BYTES = 2 * 1024 * 1024

type Sent = AgyState['sent'][number]

/** Whether agy took `sent`, or may have. */
const isSent = (sent: Sent) => sent.phase !== 'attempting'

/** The step that holds `sent` as a message written since it went out. A step's time has no milliseconds. */
function stepOf(sent: Sent, steps: readonly TranscriptStep[], now: number): TranscriptStep | undefined {
  const sentSecond = Math.floor(sent.at / 1000) * 1000

  return steps.find(
    step =>
      step.type === 'USER_INPUT' &&
      step.createdAt !== null &&
      step.createdAt >= sentSecond &&
      now - step.createdAt >= HOOK_WAIT_MS &&
      unwrapUserInput(step.content) === sent.text.trim(),
  )
}

/**
 * Marks arrived each sent message the transcript holds that no hook matched. Antigravity.app adds a message to a turn
 * that already runs its first hook, and that hook names the message before it. The turn then counts from the message's
 * step, so a turn agy starts later, whose hook repeats the message, is not read as the person typing it.
 */
export async function settleTranscriptArrivals({
  store,
  commands,
  now,
  log,
}: {
  store: Pick<UpdateHost<AgyState>, 'read' | 'update'>
  commands: CommandStore | undefined
  now: () => number
  log: (text: string) => void
}): Promise<void> {
  const s = await store.read()
  const waiting = s.sent.filter(x => isSent(x) && x.deliveryId !== null)
  if (waiting.length === 0) return
  const steps = await readTranscriptSteps(s.transcriptPath, TRANSCRIPT_TAIL_BYTES, log)
  if (!steps) return
  for (const sent of waiting) {
    const step = stepOf(sent, steps, now())
    if (!step) continue
    let settled: Sent[] = []
    await store.update(x => {
      settled = []
      if (!x.sent.some(y => y.deliveryId === sent.deliveryId && isSent(y))) return x
      const { state } = withTextArrived(x, sent.text)
      settled = x.sent.filter(y => !state.sent.includes(y))

      return { ...state, turnStartStep: Math.max(x.turnStartStep ?? 0, step.index + 1) }
    })
    for (const { deliveryId } of settled) await markArrived(commands, deliveryId)
  }
}
