import type { Context, FocusHandle } from 'gpui-kit'
import { TextareaState } from 'gpui-base'
import { REPLY_FIELD_LINES } from '../../core/view/layout'
import type { PointView } from '../../core/view/points-page'
import type { PointsEvent } from '../../core/view/ui-controller-types'
import { isEnterEdit } from './enter-edit'

type Act = (events: PointsEvent[], cx: Context) => void

type Open = { name: string; state: TextareaState; close: () => void }

/** The comment field of the window of points, held to the one the page has open. */
export class PointComment {
  private open: Open | null = null
  /** The fields the next draw leaves out, which Herdr may show until then. */
  private leaving: TextareaState[] = []

  constructor(
    private readonly focus: FocusHandle,
    private readonly act: Act,
  ) {}

  get isOpen(): boolean {
    return this.open !== null
  }

  get state(): TextareaState | null {
    return this.open?.state ?? null
  }

  /** Opens or closes the field as `point`, the one on screen, has it, and moves the keys to or from it. */
  follow(point: PointView | null, cx: Pick<Context, 'notify'>): void {
    const name = point !== null && point.field !== null ? point.name : null
    if (name === (this.open?.name ?? null)) return
    const hadField = this.open !== null
    this.leave()
    if (point === null || point.field === null) {
      if (hadField) this.focus.focus()
      return
    }
    this.open = this.opened(point.name, point.field, point.hint)
    this.open.state.focus()
    cx.notify()
  }

  private leave(): void {
    if (this.open === null) return
    this.open.close()
    this.leaving.push(this.open.state)
    this.open = null
  }

  private opened(name: string, words: string, hint: string): Open {
    const state = TextareaState.new({ placeholder: hint, value: words })
    state.set_selected_range({ start: words.length, end: words.length })
    state.set_auto_grow(1, REPLY_FIELD_LINES)
    let isClosed = false
    let text = state.value()
    let before = text
    const typed = (cx: Context) => this.act([{ type: 'point-comment', text }], cx)
    state.on('change', (_e, cx) => {
      if (isClosed) return
      before = text
      text = state.value()
      typed(cx)
    })
    state.on('submit', (e, cx) => {
      if (e.shift || isClosed) return
      if (isEnterEdit(before, text)) {
        text = before
        state.set_value(before)
        typed(cx)
      }
      this.act([{ type: 'point-comment-done' }], cx)
    })

    return { name, state, close: () => void (isClosed = true) }
  }

  /** Runs in each draw, and lets go of the fields it leaves out once it ends. */
  drawn(cx: Context): void {
    const left = this.leaving.splice(0)
    if (left.length > 0) cx.timer.after(0, () => left.forEach(state => state.release()))
  }
}
