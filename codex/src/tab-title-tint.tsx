import { useLayoutEffect, useRef } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { NEW_FADE_MS, NEW_HOLD_MS, resultClock, TITLE_TINT, type NewRow } from '../../core/view/arrivals'
import type { Feedback } from '../../core/view/feedback'
import { isMotionReduced } from './tab-sight'
import { tabState } from './tab-state'

const EASE_IN_OUT_SINE = 'cubic-bezier(0.37, 0, 0.63, 1)'
const TINT = `${TITLE_TINT * 100}%`

/**
 * A new row's title or a settled row's mark, tinted in `tone` on the clock of `row`. The tint is `--tint` of the tone mixed into the title's own
 * color, full until the row's tab is shown, held for `NEW_HOLD_MS`, then faded over `NEW_FADE_MS`. It starts at the
 * clock's point, so a row drawn again mid-fade does not start over. With reduced motion it holds for the whole time,
 * then goes in one step.
 */
export function TitleTint({
  row,
  tone,
  children,
}: {
  row: NewRow | undefined
  tone: 'key' | 'done'
  children: ComponentChildren
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const shownAt = row?.shownAt ?? null
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || shownAt === null) return
    const total = NEW_HOLD_MS + NEW_FADE_MS
    const frames = isMotionReduced()
      ? [{ '--tint': TINT }, { '--tint': TINT, offset: 0.9999 }, { '--tint': '0%' }]
      : [
          { '--tint': TINT },
          { '--tint': TINT, offset: NEW_HOLD_MS / total, easing: EASE_IN_OUT_SINE },
          { '--tint': '0%' },
        ]
    const fade = el.animate(frames, { duration: total, delay: shownAt - Date.now(), fill: 'forwards' })
    fade.finished.catch(() => undefined)

    return () => fade.cancel()
  }, [shownAt])

  return (
    <span ref={ref} class={`title-tint tint-${tone}`}>
      {children}
    </span>
  )
}

/** The ✓ or the text of row `id`'s press result `f`, tinted on `resultClock` once it is done. Any other result takes no tint. */
export function ResultTint({ id, f, children }: { id: string; f: Feedback | null; children: ComponentChildren }) {
  const seen = new Map(Object.entries(tabState.ui.closedSeen))

  return (
    <TitleTint row={resultClock(seen, id, f, Date.now())} tone="done">
      {children}
    </TitleTint>
  )
}
