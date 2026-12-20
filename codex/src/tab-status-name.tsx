import { Icon } from './row-actions'
import type { ParentChevron } from './tab-status-fold'
import { STATUS_TEXT_LINES, WAS_LABEL, WAS_MARK } from '../../core/view/status-page'
import { nameBeforeStall, nameLevelOf, STALL_GAP, WAS_LEVEL } from '../../core/view/status-page-parts'
import type { NameLevel, StallPlace, TextLevel } from '../../core/view/status-page-parts'
import type { MilestoneRow } from '../../core/view/status-goal-page'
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

/** A Prev line, which says what a Status row or milestone was before it changed. */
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

/** A milestone name's classes: `bold` when it draws bold, then its level. */
export const milestoneNameClass = (m: Pick<MilestoneRow, 'isBold' | 'isMuted' | 'mark'>) =>
  `${m.isBold ? 'bold ' : ''}${nameClassOf(m, m.isMuted ? 'muted' : 'plain')}`

/** A name's words before its last, with the space after them, and its last word, which stays with the stall word. */
function nameParts(name: string): { head: string; last: string } {
  const at = name.lastIndexOf(' ')

  return at < 0 ? { head: '', last: name } : { head: name.slice(0, at + 1), last: name.slice(at + 1) }
}

/**
 * Writes into a name line the name `nameBeforeStall` cuts, and puts the stall word after it or on its own line, so the
 * line takes at most `STATUS_TEXT_LINES` lines and no line runs past the column.
 */
function fitNameLine(el: HTMLElement | null, name: string) {
  const flowEl = el?.querySelector<HTMLElement>('.flow')
  const headEl = el?.querySelector<HTMLElement>('.head')
  const lastEl = el?.querySelector<HTMLElement>('.last')
  if (!el || !flowEl || !headEl || !lastEl) return
  const gapEl = el.querySelector<HTMLElement>('.stall-gap')
  const breakEl = el.querySelector<HTMLElement>('.stall-break')
  const write = (shown: string, place: StallPlace) => {
    const { head, last } = nameParts(shown)
    headEl.textContent = head
    lastEl.textContent = last
    const isOwnLine = place === 'own-line' && breakEl !== null
    if (gapEl) gapEl.hidden = isOwnLine
    if (breakEl) breakEl.hidden = !isOwnLine
  }
  const range = document.createRange()
  range.selectNodeContents(flowEl)
  const fits = () => {
    const rects = [...range.getClientRects()]
    const right = el.getBoundingClientRect().right
    const lineCount = new Set(rects.map(r => Math.round(r.top))).size

    return lineCount <= STATUS_TEXT_LINES && rects.every(r => r.right <= right + 0.5)
  }
  const { shown, place } = nameBeforeStall(name, (x, at) => {
    write(x, at)
    return fits()
  })
  write(shown, place)
}

/**
 * A row's name with its stall word after `STALL_GAP`, muted, then a parent's chevron, on the line of the name's last
 * word, which a wrap never splits from them.
 */
export function NameLine({
  name,
  stall,
  chevron = null,
}: {
  name: string
  stall: StatusStall | null
  chevron?: ParentChevron | null
}) {
  if (!stall && !chevron)
    return (
      <div class="clamp" style={{ '--lines': STATUS_TEXT_LINES }}>
        {name}
      </div>
    )
  const { head, last } = nameParts(name)

  return (
    <div ref={el => fitNameLine(el, name)}>
      <span class="flow">
        <span class="head">{head}</span>
        <span class="unbroken">
          <span class="last">{last}</span>
          {stall ? (
            <>
              <span class="muted stall stall-gap">{STALL_GAP}</span>
              <br class="stall-break" hidden />
              <span class="muted stall">{stall.text}</span>
            </>
          ) : null}
          {chevron ? (
            <span class={`${levelClass(chevron.level)} parent-chevron`}>
              {' '}
              <Icon name={chevron.isFolded ? 'right' : 'down'} />
              {chevron.isFolded ? <span class="parent-count"> {chevron.count}</span> : null}
            </span>
          ) : null}
        </span>
      </span>
    </div>
  )
}
