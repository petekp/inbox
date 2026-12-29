import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { cutLine } from '../../core/domain/text'
import { MIN_TEXT_COLUMN_PT, RESPONSE_LEAD_PT } from '../../core/view/layout'
import { responseWords } from '../../core/view/response'
import { settledLabel, type SettledState } from '../../core/view/rows'
import { settledLine } from '../../core/view/settled-line'
import type { InputKind } from '../../core/view/ui-controller-types'
import { Sep } from './tab-parted'
import { UndoPlace, type UndoLook } from './tab-parts'
import { ResponseArrow } from './tab-response'
import { isUndoing } from './tab-press'
import { isUndoLeft } from './settle'

/**
 * A settled row's result cut at a word to one line `width` px wide (`cutLine`), or null when it fits whole. It tries each
 * cut in a hidden copy of `label` beside it, which takes the same font, and drops the copy after.
 */
function labelCutOf(label: HTMLElement, text: string, width: number): string | null {
  const copy = label.cloneNode(true) as HTMLElement
  copy.style.cssText = `position: absolute; visibility: hidden; white-space: nowrap; overflow: hidden; text-indent: 0; margin: 0; padding: 0; max-width: none; width: ${width}px`
  label.after(copy)
  const cut = cutLine(text, shown => {
    copy.textContent = shown

    return copy.scrollWidth <= copy.clientWidth + 0.5
  })
  copy.remove()

  return cut === text ? null : cut
}

const drawnLooks = new Map<string, UndoLook>()

/**
 * How the Undo of the settled row or PR `id` looks. One whose form `isGoing` keeps the look it last had, so it fades out
 * with that form and never sooner.
 */
export function undoLook(id: string, state: SettledState, start: number, isGoing: boolean): UndoLook {
  const last = drawnLooks.get(id)
  if (isGoing && last) return last
  const isLive = state.canUndo && isUndoLeft(start, Date.now())
  const look = isUndoing(id) ? 'undoing' : isLive ? 'live' : 'spent'
  drawnLooks.set(id, look)

  return look
}

type Button = { start: number; look: UndoLook; isGoing: boolean; onUndo: (by: InputKind) => void }

/**
 * A settled row's result and the button at its right end, which share a line of their own when they do not fit beside
 * the title. `settledLine` gives the result's room there, and puts the button under it in a tab too narrow for both. Until
 * the first measure, CSS truncates the result.
 */
function SettledResult({ state, button }: { state: SettledState; button: Button }) {
  const line = settledLabel(state)
  const words = responseWords(line)
  const isResponse = words !== null
  const text = words ?? line
  const ref = useRef<HTMLSpanElement>(null)
  const [fitted, setFitted] = useState<{ cut: string | null; isButtonUnder: boolean }>({
    cut: null,
    isButtonUnder: false,
  })
  useLayoutEffect(() => {
    const part = ref.current
    const line = part?.parentElement
    const label = part?.querySelector<HTMLElement>('.outcome-label')
    if (!part || !line || !label) return
    let width = -1
    const fit = () => {
      const room = line.getBoundingClientRect().width - parseFloat(getComputedStyle(part).paddingLeft)
      if (Math.abs(room - width) < 0.5) return
      width = room
      const key = part.querySelector<HTMLElement>('.key.undo')
      const { isButtonUnder, resultRoom } = key
        ? settledLine(room, {
            button: key.getBoundingClientRect().width,
            gap: parseFloat(getComputedStyle(part).columnGap),
            minResult: MIN_TEXT_COLUMN_PT,
          })
        : { isButtonUnder: false, resultRoom: room }
      setFitted({ cut: labelCutOf(label, text, resultRoom - (isResponse ? RESPONSE_LEAD_PT : 0)), isButtonUnder })
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(line)

    return () => watch.disconnect()
  }, [text, isResponse, state.offersUndo, state.undoLabel])
  const isOnOwnLine = fitted.cut !== null || fitted.isButtonUnder

  return (
    <span
      ref={ref}
      class={`part settled-result${isOnOwnLine ? ' own-line' : ''}${fitted.isButtonUnder ? ' button-under' : ''}`}
    >
      <Sep />
      {isResponse ? <ResponseArrow /> : null}
      <span class="outcome-label">{fitted.cut ?? text}</span>
      <UndoPlace {...state} {...button} />
    </span>
  )
}

/** A settled row's or PR's line: `title`, a `.parted` part, then its result with the button, its note and why a press failed. */
export function SettledLine({
  title,
  state,
  button,
  error,
}: {
  title: ComponentChildren
  state: SettledState
  button: Button
  error: string | null
}) {
  return (
    <div class="settled-line parted">
      {title}
      <SettledResult state={state} button={button} />
      {state.note === undefined ? null : (
        <span class="part settled-note">
          <Sep />
          {state.note}
        </span>
      )}
      {error ? (
        <span class="part tone-error">
          <Sep />
          {error}
        </span>
      ) : null}
    </div>
  )
}
