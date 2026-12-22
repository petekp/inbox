import { Frames, inputOf, type Step } from './frames'

export const REPORT_MS = 4

export function wakeFramesOf(
  steps: Step[],
  ms: number,
  timerLateMs = 0,
  sampleMs = 0,
  lateOnce: { from: number; ms: number } | null = null,
) {
  const frames = new Frames(0)
  frames.sampleMs = sampleMs
  const start = 1_000_000
  let at = 0
  let drawn = -1
  let isLateDone = false
  while (at < ms) {
    const index = Math.max(
      steps.findLastIndex(([from]) => at >= from),
      0,
    )
    const step = steps[index]
    if (!step) break
    const folded = index === drawn ? [] : steps.slice(drawn + 1, index + 1)
    const { isInput, isAnswer } = inputOf(folded)
    const drawnAt = at
    const wakeAt = (wake: number | null, isMeasured: boolean) => {
      const nextStep = steps.find(([from]) => from > drawnAt)?.[0] ?? Infinity
      const woken = wake === null ? Infinity : wake - start + timerLateMs
      at = Math.max(drawnAt + 1, Math.min(nextStep, woken, isMeasured ? drawnAt + REPORT_MS : Infinity, ms))
      if (lateOnce !== null && !isLateDone && drawnAt >= lateOnce.from) {
        at += lateOnce.ms
        isLateDone = true
      }

      return start + at
    }
    frames.draw(step[1], start + at, isInput, undefined, wakeAt, isAnswer)
    drawn = index
  }

  return {
    fading: frames.fading.map(f => ({ ...f, at: f.at - start })),
    shown: frames.shown.map(s => ({ ...s, at: s.at - start })),
    titles: frames.titles.map(t => ({ ...t, at: t.at - start })),
    samples: frames.samples.map(s => ({ ...s, at: s.at - start })),
  }
}
