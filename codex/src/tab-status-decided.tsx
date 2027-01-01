import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { cutLine } from '../../core/domain/text'
import { CHOICE_FIELD } from '../../core/view/choice-reply'
import { cancelKey } from '../../core/view/held-cancel'
import type { DecidedChoice } from '../../core/view/decided-line'
import { ROW_COPY } from '../../core/view/rows'
import { Icon } from './row-actions'
import {
  choiceMotion,
  choiceReasonMotion,
  choiceTextMotion,
  decidedListMotion,
  decidedMotion,
} from './tab-decided-steps'
import type { DrawnDecided } from './tab-decided-steps'
import { clickFold, toggleStatusFold } from './tab-fold-all'
import { lineMotion } from './tab-line-steps'
import { CHOICE_ATTRIBUTE } from './tab-shown'
import { tabState } from './tab-state'
import { StatusField } from './tab-status-field'
import { Keys } from './tab-status-line'

let measuring: CanvasRenderingContext2D | null | undefined

/** `text` cut at a word to the one line `el` has room for. */
function lineOf(el: HTMLElement, text: string): string {
  measuring ??= document.createElement('canvas').getContext('2d')
  const measure = measuring
  if (!measure) return text
  measure.font = getComputedStyle(el).font
  const room = el.getBoundingClientRect().width

  return cutLine(text, t => measure.measureText(t).width <= room)
}

/** A choice's text: whole while it is open, else cut at a word to one line, and cut again when the line's width changes. */
function ChoiceText({ id, text, isWhole }: { id: string; text: string; isWhole: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState<string | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || isWhole) return setCut(null)
    const fit = () => setCut(lineOf(el, text))
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(el)

    return () => watch.disconnect()
  }, [text, isWhole])

  return (
    <span ref={ref} class={isWhole ? 'decided-text' : 'decided-text one-line'} {...lineMotion(choiceTextMotion(id))}>
      {isWhole ? text : (cut ?? text)}
    </span>
  )
}

/** The button of an open choice. Cancel fades out once its time is over, and its space stays while `keepsKeySpace` says so. */
function ChoiceKey({ id, reply }: Pick<DecidedChoice, 'id' | 'reply'>) {
  const { keepsKeySpace = false } = reply
  const key = keepsKeySpace ? cancelKey(id) : reply.key

  return key === null ? null : (
    <div class={keepsKeySpace ? 'decided-key spent' : 'decided-key'} inert={keepsKeySpace}>
      <Keys keys={[key]} />
    </div>
  )
}

/** What is under an open choice: its reason, what became of the person's reply, then Change this or the field it opened. */
const ChoiceReason = ({ id, why, reply }: DecidedChoice) => (
  <div class="decided-reason" {...lineMotion(choiceReasonMotion(id))}>
    {why === null ? null : <div class="muted">{why}</div>}
    {reply.result === null ? null : (
      <div class={reply.result.tone === 'error' ? 'tone-error' : 'muted'}>{reply.result.text}</div>
    )}
    {tabState.ui.typing === id ? (
      <StatusField id={id} hint={CHOICE_FIELD.placeholder} submit={ROW_COPY.send} />
    ) : (
      <ChoiceKey id={id} reply={reply} />
    )}
  </div>
)

/** The line that counts the choices the agent made alone. Open, it lists them, and a press on one opens what is under it. */
export function DecidedLines({ title, list, choices, reasons }: DrawnDecided) {
  return (
    <>
      {title.map(({ id, line, isOpen }) => (
        <div key={id} class="decided" {...lineMotion(decidedMotion(id))}>
          <button
            type="button"
            class="fold decided-title"
            aria-expanded={isOpen}
            data-turns={line.foldId}
            onClick={e => clickFold(e, isOpen, () => toggleStatusFold(line.foldId))}
          >
            {line.text}
            <Icon name={isOpen ? 'down' : 'right'} />
          </button>
          {list.map(l => (
            <div key={l.id} class="decided-list" {...lineMotion(decidedListMotion(l.id))}>
              {choices.map(c => (
                <div
                  key={c.id}
                  class="decided-choice"
                  {...{ [CHOICE_ATTRIBUTE]: c.id }}
                  {...lineMotion(choiceMotion(c.id))}
                >
                  <button
                    type="button"
                    class="decided-press"
                    aria-expanded={c.isOpen}
                    data-turns={c.foldId}
                    onClick={e => clickFold(e, c.isOpen, () => toggleStatusFold(c.foldId))}
                  >
                    <ChoiceText id={c.id} text={c.text} isWhole={c.isOpen} />
                  </button>
                  {reasons
                    .filter(r => r.id === c.id)
                    .map(r => (
                      <ChoiceReason key={r.id} {...r} />
                    ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
    </>
  )
}
