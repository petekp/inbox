import { RUNNING_PULSE_MS } from '../../core/view/timing'
import * as layout from '../../core/view/layout'
import { SCROLL_FADE_MS, SCROLL_FADE_PT } from '../../core/view/scroll-fades'
import { BUTTON_LABEL } from '../../core/view/tones'
import { ENTER_FADE_MS, enterDelayMs, FADE_MS, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { FADE_EASING } from './tab-glide'
import { setPageWidth } from './tab-goal-place'
import { tabState } from './tab-state'

/** The shared spacing scale, as the CSS variables the tab's styles read. */
const SPACING_VARIABLES: [string, number][] = [
  ['--unit', layout.SPACE_UNIT],
  ['--line', layout.LINE_PT],
  ['--inside-gap', layout.INSIDE_GAP_PT],
  ['--list-gap', layout.LIST_GAP_PT],
  ['--child-gap', layout.CHILD_GAP_PT],
  ['--item-gap', layout.ITEM_GAP_PT],
  ['--head-gap', layout.HEAD_GAP_PT],
  ['--list-margin', layout.LIST_MARGIN_PT],
  ['--control-gap', layout.CONTROL_GAP_PT],
  ['--section-gap', layout.SECTION_GAP_PT],
  ['--edge', layout.EDGE_PT],
  ['--empty-max-width', layout.EMPTY_STATE_MAX_WIDTH_PT],
  ['--text-field-max-width', layout.TEXT_FIELD_MAX_WIDTH_PT],
  ['--mark', layout.MARK_PT],
  ['--centered-mark-left', layout.CENTERED_MARK_LEFT_PT],
  ['--path-mark-clear', layout.PATH_MARK_CLEAR_PT],
  ['--row-pad', layout.ROW_PAD_PT],
  ['--banner-pad-y', layout.BANNER_PAD_Y_PT],
  ['--banner-gap', layout.BANNER_GAP_PT],
  ['--button-pad-x', layout.BUTTON_PAD_X_PT],
  ['--button-border', layout.BUTTON_BORDER_PT],
  ['--pill-pad-x', layout.TEXT_PILL_PAD_X_PT],
  ['--fill-inset', layout.FILL_INSET_PT],
  ['--fill-radius', layout.FILL_RADIUS_PT],
  ['--response-icon', layout.RESPONSE_ICON_PT],
  ['--response-gap', layout.RESPONSE_GAP_PT],
  ['--open-trunk-top', layout.OPEN_TRUNK_TOP_PT],
  ['--scroll-fade-top', SCROLL_FADE_PT.top],
  ['--scroll-fade-bottom', SCROLL_FADE_PT.bottom],
]

export function applyPageVariables() {
  for (const [name, pt] of SPACING_VARIABLES) document.documentElement.style.setProperty(name, `${pt}px`)
  document.documentElement.style.setProperty('--button-weight', String(BUTTON_LABEL.weight))
  document.documentElement.style.setProperty('--quiet-button', `var(--${BUTTON_LABEL.quietLevel})`)
  document.documentElement.style.setProperty('--pulse', `${RUNNING_PULSE_MS}ms`)
  document.documentElement.style.setProperty('--fade', `${FADE_MS}ms ${FADE_EASING}`)
  document.documentElement.style.setProperty('--settle', `${HEIGHT_SETTLE_MS}ms ease-out`)
  document.documentElement.style.setProperty('--settle-time', `${HEIGHT_SETTLE_MS}ms`)
  document.documentElement.style.setProperty('--leave-fade', `${LEAVE_FADE_MS}ms ${FADE_EASING}`)
  document.documentElement.style.setProperty('--leave-fade-time', `${LEAVE_FADE_MS}ms`)
  document.documentElement.style.setProperty('--page-fade', `${ENTER_FADE_MS}ms ${FADE_EASING}`)
  document.documentElement.style.setProperty('--scroll-fade-in', `${SCROLL_FADE_MS.enter}ms ${FADE_EASING}`)
  document.documentElement.style.setProperty('--scroll-fade-out', `${SCROLL_FADE_MS.leave}ms ${FADE_EASING}`)
  const lineWait = enterDelayMs(layout.LINE_PT)
  document.documentElement.style.setProperty('--enter-fade', `${ENTER_FADE_MS}ms ${FADE_EASING} ${lineWait}ms`)
  watchPageWidth()
}

/** Sets an open row's columns for a page `width` wide, and a PR's rows' own, whose titles start a mark further in. */
function setOpenRowColumns(width: number) {
  const titleRoom = width - 2 * layout.EDGE_PT - layout.MARK_PT
  for (const [prefix, room] of [
    ['--open', titleRoom],
    ['--pr-open', titleRoom - layout.MARK_PT],
  ] as const) {
    const { step, trunk, armEnd } = layout.openRowColumns(room)
    const { style } = document.documentElement
    style.setProperty(`${prefix}-step`, `${step}px`)
    style.setProperty(`${prefix}-trunk`, `${trunk}px`)
    style.setProperty(`${prefix}-arm-end`, `${armEnd}px`)
  }
}

let widthWatch: ResizeObserver | null = null

/** Sets the Status step and an open row's columns from the page's width, and again at once whenever the width changes. */
function watchPageWidth() {
  const setWidth = (width: number) => {
    setPageWidth(width)
    setOpenRowColumns(width)
  }
  setWidth(document.body.clientWidth)
  widthWatch ??= new ResizeObserver(entries => {
    if (tabState.isDisposed) return widthWatch?.disconnect()
    const width = entries.at(-1)?.contentRect.width
    if (width !== undefined) setWidth(width)
  })
  widthWatch.observe(document.body)
}
