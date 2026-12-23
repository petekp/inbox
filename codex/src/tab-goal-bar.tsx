import type { GoalBar, GoalSegment } from '../../core/view/goal-bar'
import { lineMotion } from './tab-line-steps'
import { barMotion } from './tab-status-steps'

const segmentClass = (s: GoalSegment | undefined) =>
  ['goal-segment', `segment-is-${s ? s.state : 'spare'}`, s?.tone ? `toned tone-${s.tone}` : '']
    .filter(Boolean)
    .join(' ')

/** The goal's progress bar, under its text. It draws every slot, the empty ones with no width, so a segment that comes grows in its place. */
export function ProgressBar({ id, bar }: { id: string; bar: GoalBar }) {
  const slots = Array.from({ length: bar.slots }, (_, n) => bar.segments[n])

  return (
    <div {...lineMotion(barMotion(id))}>
      <div class="goal-bar" role="img" aria-label={bar.label} style={{ '--slots': bar.slots }}>
        {slots.map((s, n) => (
          <span key={n} class={segmentClass(s)}>
            <span class="segment-to-come" />
            <span class="segment-under-way" />
            <span class="segment-done" />
          </span>
        ))}
      </div>
    </div>
  )
}
