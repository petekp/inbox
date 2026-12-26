import { markArrived } from '../../core/runtime/remote-command-state'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import type { UpdateHost } from '../../core/runtime/session-host'
import { withSentArrived } from '../../core/runtime/session-turns'
import type { AgyState } from './state'
import { unwrapUserInput } from './transcript'
import type { TranscriptStep } from './transcript'
import { readTranscriptSteps } from './transcript-file'

/** How long a sent message waits for the first hook of its turn before the transcript settles it. */
const HOOK_WAIT_MS = 10_000
const TRANSCRIPT_TAIL_BYTES = 256 * 1024

type Sent = AgyState['sent'][number]
type Waiting = Sent & { deliveryId: string; pressedAt: number }

const isWaiting = (x: Sent): x is Waiting => x.phase === 'accepted' && x.deliveryId !== null && x.pressedAt !== null

/** Whether the transcript holds `x` as a message written since its press. A step's time has no milliseconds. */
function isInTranscript(x: Waiting, steps: readonly TranscriptStep[]): boolean {
  const pressedSecond = Math.floor(x.pressedAt / 1000) * 1000

  return steps.some(
    step =>
      step.type === 'USER_INPUT' &&
      step.createdAt !== null &&
      step.createdAt >= pressedSecond &&
      unwrapUserInput(step.content) === x.text.trim(),
  )
}

/**
 * Marks arrived each sent message the transcript holds that no hook matched. Antigravity.app adds a message to a turn
 * that already runs its first hook, and that hook names the message before it.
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
  const waiting = s.sent.filter(isWaiting).filter(x => now() - x.at >= HOOK_WAIT_MS)
  if (waiting.length === 0) return
  const steps = await readTranscriptSteps(s.transcriptPath, TRANSCRIPT_TAIL_BYTES, log)
  if (!steps) return
  for (const sent of waiting.filter(x => isInTranscript(x, steps))) {
    await store.update(x =>
      x.sent.some(y => y.deliveryId === sent.deliveryId && y.phase === 'accepted') ? withSentArrived(x, sent.text) : x,
    )
    await markArrived(commands, sent.deliveryId)
  }
}
