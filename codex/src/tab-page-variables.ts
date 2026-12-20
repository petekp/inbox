import { RUNNING_PULSE_MS } from '../../core/view/timing'
import * as layout from '../../core/view/layout'
import { ENTER_FADE_MS, enterDelayMs, FADE_MS, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { FADE_EASING } from './tab-glide'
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
  ['--path-mark-clear', layout.PATH_MARK_CLEAR_PT],
  ['--row-pad', layout.ROW_PAD_PT],
  ['--banner-pad-y', layout.BANNER_PAD_Y_PT],
  ['--banner-gap', layout.BANNER_GAP_PT],
  ['--button-pad-x', layout.BUTTON_PAD_X_PT],
  ['--button-border', layout.BUTTON_BORDER_PT],
  ['--pill-pad-x', layout.TEXT_PILL_PAD_X_PT],
  ['--fill-inset', layout.FILL_INSET_PT],
  ['--fill-radius', layout.FILL_RADIUS_PT],
]

export function applyPageVariables() {
  for (const [name, pt] of SPACING_VARIABLES) document.documentElement.style.setProperty(name, `${pt}px`)
  document.documentElement.style.setProperty('--pulse', `${RUNNING_PULSE_MS}ms`)
  document.documentElement.style.setProperty('--fade', `${FADE_MS}ms ${FADE_EASING}`)
  document.documentElement.style.setProperty('--settle', `${HEIGHT_SETTLE_MS}ms ease-out`)
  document.documentElement.style.setProperty('--settle-time', `${HEIGHT_SETTLE_MS}ms`)
  document.documentElement.style.setProperty('--leave-fade', `${LEAVE_FADE_MS}ms ${FADE_EASING}`)
  document.documentElement.style.setProperty('--leave-fade-time', `${LEAVE_FADE_MS}ms`)
  document.documentElement.style.setProperty('--page-fade', `${ENTER_FADE_MS}ms ${FADE_EASING}`)
  const lineWait = enterDelayMs(layout.LINE_PT)
  document.documentElement.style.setProperty('--enter-fade', `${ENTER_FADE_MS}ms ${FADE_EASING} ${lineWait}ms`)
  watchStatusStep()
}

let stepWatch: ResizeObserver | null = null
let pageWidth: number | null = null
let drawnGoalMet: boolean | null = null

/**
 * Sets the Status list's indent step for the drawn Status: a met goal's milestones sit a mark further in. When a draw
 * meets or reopens the goal, the step glides with the milestones' slide (`status-step-glides`).
 */
export function setStatusStep() {
  const page = tabState.view?.statusPage
  if (!page) return
  const isGoalMet = page.goal?.isMet === true
  if (drawnGoalMet !== null && drawnGoalMet !== isGoalMet) document.documentElement.classList.add('status-step-glides')
  drawnGoalMet = isGoalMet
  applyStatusStep()
}

/** Sets `--status-step` and `--status-actions-outdent` from the page's width and the drawn goal. */
function applyStatusStep() {
  if (pageWidth === null) return
  const inset = layout.statusRowsInsetPt(drawnGoalMet === true)
  const step = layout.indentStep(pageWidth, layout.STATUS_INDENT_PT, inset)
  document.documentElement.style.setProperty('--status-step', `${step}px`)
  document.documentElement.style.setProperty(
    '--status-actions-outdent',
    `${layout.actionsOutdent(step, layout.STATUS_INDENT_PT)}px`,
  )
}

/** Sets the step from the page's width, and again at once whenever the width changes. */
function watchStatusStep() {
  const setWidth = (width: number) => {
    pageWidth = width
    document.documentElement.classList.remove('status-step-glides')
    applyStatusStep()
  }
  setWidth(document.body.clientWidth)
  stepWatch ??= new ResizeObserver(entries => {
    if (tabState.isDisposed) return stepWatch?.disconnect()
    const width = entries.at(-1)?.contentRect.width
    if (width !== undefined) setWidth(width)
  })
  stepWatch.observe(document.body)
}
