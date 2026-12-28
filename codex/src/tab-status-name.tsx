import { useRef } from 'preact/hooks'
import { STATUS_TEXT_LINES, WAS_LABEL, WAS_MARK } from '../../core/view/status-page'
import { nameLevelOf, STALL_GAP, WAS_LEVEL } from '../../core/view/status-page-parts'
import type { NameLevel, TextLevel } from '../../core/view/status-page-parts'
import { nameBeforeStall } from '../../core/view/status-name-line'
import type { NameLine as NameLineParts } from '../../core/view/status-name-line'
import type { StatusStall } from '../../core/view/status-page'

const LEVEL_CLASS: Record<TextLevel, string> = { muted: 'muted', faint: 'faint' }

/** The class that draws a line at a text level. */
export const levelClass = (level: TextLevel): string => LEVEL_CLASS[level]

/** A Prev line's text: its mark, hidden from screen readers, its word, then what the line replaced. */
export const WasText = ({ was }: { was: string }) => (
  <>
    <span aria-hidden="true">{`${WAS_MARK} `}</span>
    {WAS_LABEL}
    {was}
  </>
)

/** A Prev line, which says what a Status row was before it changed. */
export const WasLine = ({ was }: { was: string }) => (
  <div class={`${levelClass(WAS_LEVEL)} clamp`} style={{ '--lines': STATUS_TEXT_LINES }}>
    <WasText was={was} />
  </div>
)

/** The class that draws a Status row's name at the level `nameLevelOf` gives it: none for plain, else the level's own. */
export function nameClassOf(row: { mark: string }, otherwise: NameLevel): string {
  const level = nameLevelOf(row, otherwise)

  return level === 'plain' ? '' : level
}

const NO_BREAK_SPACE = '\u00a0'

/** A name's words before its last, with the space after them, and its last word, which stays with the stall word. */
function nameParts(words: string[]): { head: string; last: string } {
  const whole = words.map(word => word.replaceAll(' ', NO_BREAK_SPACE))
  const last = whole.at(-1) ?? ''
  const before = whole.slice(0, -1)

  return { head: before.length === 0 ? '' : `${before.join(' ')} `, last }
}

let measuring: CanvasRenderingContext2D | null | undefined

/**
 * Writes into a name line the name `nameBeforeStall` cuts, and puts the stall word after it or on its own line. The
 * browser lays the line out, so a line count comes from its line boxes, and a line box past the column counts as too
 * many lines.
 */
function fitNameLine(el: HTMLElement | null, name: string, stall: string) {
  const flowEl = el?.querySelector<HTMLElement>('.flow')
  const headEl = el?.querySelector<HTMLElement>('.head')
  const lastEl = el?.querySelector<HTMLElement>('.last')
  if (!el || !flowEl || !headEl || !lastEl) return
  const gapEl = el.querySelector<HTMLElement>('.stall-gap')
  const breakEl = el.querySelector<HTMLElement>('.stall-break')
  const stallEl = el.querySelector<HTMLElement>('.stall-words')
  measuring ??= document.createElement('canvas').getContext('2d')
  const measure = measuring
  if (measure) measure.font = getComputedStyle(el).font
  const textWidth = (text: string) => (measure ? measure.measureText(text).width : 0)
  const write = (line: NameLineParts) => {
    const { head, last } = nameParts(line.words)
    headEl.textContent = head
    lastEl.textContent = last
    lastEl.classList.toggle('wider-than-column', textWidth(last) > el.clientWidth)
    const isOwnLine = line.place === 'own-line'
    if (gapEl) gapEl.hidden = isOwnLine
    if (breakEl) breakEl.hidden = !isOwnLine
    if (stallEl) stallEl.textContent = line.stallWords.map(w => w.replaceAll(' ', NO_BREAK_SPACE)).join(' ')
  }
  const range = document.createRange()
  range.selectNodeContents(flowEl)
  const lineCount = (line: NameLineParts) => {
    write(line)
    const rects = [...range.getClientRects()]
    const right = el.getBoundingClientRect().right
    const isPastColumn = rects.some(r => r.right > right + 0.5)

    return isPastColumn ? Infinity : new Set(rects.map(r => Math.round(r.top))).size
  }
  write(nameBeforeStall(name, stall, { width: el.clientWidth, textWidth, lineCount }))
}

/** A row's name with its stall word after `STALL_GAP`, in its tone, on the line of the name's last word, which a wrap never splits from it. */
export function NameLine({ name, stall }: { name: string; stall: StatusStall | null }) {
  if (!stall)
    return (
      <div class="clamp" style={{ '--lines': STATUS_TEXT_LINES }}>
        {name}
      </div>
    )
  const { head, last } = nameParts(name.split(' '))

  return (
    <div ref={el => fitNameLine(el, name, stall.text)}>
      <span class="flow">
        <span class="head">{head}</span>
        <span class="unbroken">
          <span class="last">{last}</span>
          <span class="muted stall stall-gap">{STALL_GAP}</span>
          <br class="stall-break" hidden />
          <span class={`${stall.tone === 'error' ? 'tone-error' : 'muted'} stall stall-words`}>{stall.text}</span>
        </span>
      </span>
    </div>
  )
}

/** A short text that fades in when it takes the place of another, so the words do not switch in one frame. */
export function ChangedText({ text, class: name = '' }: { text: string; class?: string }) {
  const shown = useRef({ text, isChanged: false })
  if (shown.current.text !== text) shown.current = { text, isChanged: true }

  return (
    <span key={text} class={shown.current.isChanged ? `${name} changed-text`.trim() : name || undefined}>
      {text}
    </span>
  )
}
