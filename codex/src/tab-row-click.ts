import { ANSWER_REACH_PT, CONTROL_REACH_PT } from '../../core/view/layout'

/** What in an open row keeps its own click, as `tab-css/rows.css` names it for the row's press tint. */
const CONTROLS = 'button:not(.line), a, textarea, .copy-box'

/** Whether the event started on a control. Its path still holds the control after a redraw. */
export const isOnControl = (e: Event) =>
  e.composedPath().some(n => (n as Partial<Element>).matches?.(CONTROLS) === true)

/** Whether the pointer is within the reach of a button or a field of `row` that takes clicks. A link has none. */
export function isByControl({ clientX: x, clientY: y }: MouseEvent, row: Element): boolean {
  return Array.from(row.querySelectorAll('button:not(.line, .link), textarea')).some(control => {
    const r = control.getBoundingClientRect()
    if (r.width === 0 || control.closest('[inert]')) return false
    const reachY = control.closest('[data-part="answer"]') ? ANSWER_REACH_PT : CONTROL_REACH_PT
    const isBeside = x >= r.left - CONTROL_REACH_PT && x <= r.right + CONTROL_REACH_PT

    return isBeside && y >= r.top - reachY && y <= r.bottom + reachY
  })
}
