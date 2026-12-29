import { div } from 'gpui-kit'
import type { ClickEvent, Context, Element, FocusHandle, KeyEvent } from 'gpui-kit'
import { ClickRun } from '../../core/view/click-run'
import { pointsPage } from '../../core/view/points-page'
import type { PointsPage, PointView } from '../../core/view/points-page'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import type { PointsEvent } from '../../core/view/ui-controller-types'
import type { Button } from './blocks'
import { buttonEvents } from './controller'
import { inkOver, pointsArtEl } from './paint-points-art'
import { pointsBandEl, pointsFieldEl } from './paint-points-band'
import { pointsBarEl } from './paint-points-bar'
import { pointsCaptionEl } from './paint-points-caption'
import type { PointsActs } from './paint-points-parts'
import { flatten } from './paint-theme'
import { paintEnvOf } from './paint-env'
import { PointLayers } from './point-layers'
import type { PictureShown } from './point-pictures'
import { artAhead, artOf, picturesOf } from './points-art'
import type { Art } from './points-art'
import { captionOf } from './points-caption'
import { PointComment } from './points-comment'
import { layoutOf } from './points-layout'
import { pointsLinks } from './points-link'
import type { PointsLink } from './points-link'
import { openingOf, withSends } from './points-out'
import type { PointOpening } from './points-out'

type Host = {
  props(): unknown
  closeOverlay(id: string): unknown
  window(): { fullscreen?: boolean } | null
  theme(): Parameters<typeof paintEnvOf>[0]
  settings(): Parameters<typeof paintEnvOf>[1]
}

/** How many pictures the window has copied at once. */
const MOST_COPYING = 4
/** How long a picture is on its way before the window says so. */
const WAIT_TOLD_MS = 600
/** The room the window's own buttons take at the bar's left, and the bar's edge in full screen. */
const BAR_LEFT = { withButtons: 78, bare: 10 }
const CONTEXT = 'InboxPoints'
const BACK = 'inbox-points-back'

/** The way the words unfold: all of them open over the picture, or closing until `until`. */
type Unfolded = { name: string; height: number | null; until: number | null }

/**
 * The window of a question's points, which covers all of Herdr's. It shows one point at a time, its picture as large as
 * fits. The state it draws is the session page's, in the pane that opened it, which also runs what the person does here.
 */
export class PointsWindow {
  private readonly link: PointsLink | null
  private readonly layers = new PointLayers()
  private readonly arts = new Map<string, Art>()
  private readonly clicks = new ClickRun()
  private readonly copying = new Set<string>()
  private readonly focus: FocusHandle
  private readonly comment: PointComment
  /** The page as last drawn. It stays while the session cannot be read for a moment. */
  private page: PointsPage | null = null
  private opening: PointOpening | null = null
  private unfolded: Unfolded | null = null
  /** The picture on its way that fills the window, and since when. */
  private waiting: { key: string; since: number } | null = null

  constructor(
    private readonly herdr: Host,
    private readonly own: { name: string; overlay: string },
    cx: Context,
  ) {
    this.link = pointsLinks.get(own.name) ?? null
    this.focus = cx.focus_handle()
    this.comment = new PointComment(this.focus, (events, eventCx) => this.act(events, eventCx))
    const { link } = this
    // A reload of the mod drops the link, so this copy has no page to show.
    if (link === null) {
      cx.timer.after(0, () => herdr.closeOverlay(own.overlay))
      return
    }
    cx.bind_keys([{ keystroke: 'escape', action: BACK, context: CONTEXT }])
    this.readPage()
    // GPUI cannot move focus during render.
    cx.timer.after(0, () => this.focus.focus())
    cx.spawn(async later => {
      for (;;) {
        await new Promise<void>(resolve => {
          link.changed = resolve
        })
        this.readPage()
        this.comment.follow(this.point, later)
        later.notify()
      }
    })
  }

  private get point(): PointView | null {
    return this.page?.points[this.page.at] ?? null
  }

  /** Closes the page when Herdr closed the window itself, as cmd-w does. The answers stay unsent. */
  close(): void {
    const isByHerdr = pointsLinks.delete(this.own.name)
    if (isByHerdr) this.link?.closed()
  }

  private readPage(): void {
    const { ui, view, queue } = this.link?.page ?? {}
    const page = ui && view ? pointsPage(ui, view, 'herdr') : null
    if (!page || !view || !queue) return
    this.page = withSends(page, queue)
    this.opening = openingOf(page, view, queue)
  }

  private act(events: PointsEvent[], cx: Context): void {
    this.link?.run(cx, own => this.link?.page.apply(events, own))
    this.changed(cx)
  }

  private press(button: Button, cx: Context): void {
    const { link } = this
    if (link === null) return
    const { page } = link
    const from = { button, view: page.view }
    link.run(cx, own => page.apply(buttonEvents(button.does, page.ui, 'click'), own, from))
    this.changed(cx)
  }

  private changed(cx: Context): void {
    if (!pointsLinks.has(this.own.name)) return
    this.readPage()
    this.comment.follow(this.point, cx)
    cx.notify()
  }

  private readonly acts: PointsActs = {
    on:
      (events, turns = null) =>
      (e, cx) => {
        cx.stop_propagation()
        if (this.clicks.takes(e.click_count, turns)) this.act(events, cx)
      },
    press: button => (e, cx) => {
      cx.stop_propagation()
      if (this.clicks.takes(e.click_count, null)) this.press(button, cx)
    },
    turnCaption: (e, cx) => this.turnCaption(e, cx),
  }

  private turnCaption(e: ClickEvent, cx: Context): void {
    cx.stop_propagation()
    const { point } = this
    if (point === null || !this.clicks.takes(e.click_count, 'caption')) return
    const isOpen = this.unfolded?.name === point.name && this.unfolded.until === null
    const until = Date.now() + (this.link?.isMotionReduced() ? 0 : HEIGHT_SETTLE_MS)
    const height = this.unfolded?.name === point.name ? this.unfolded.height : null
    this.unfolded = { name: point.name, height, until: isOpen ? until : null }
    if (isOpen) cx.timer.after(Math.max(0, until - Date.now()), own => own.notify())
    cx.notify()
  }

  private onKey({ key, modifiers }: KeyEvent, cx: Context): void {
    const { page, point } = this
    const isChord = modifiers.platform || modifiers.control || modifiers.alt
    if (page === null || point === null || isChord || this.comment.isOpen) return
    const events = this.keyEvents(key, page, point)
    if (events.length === 0) return
    cx.stop_propagation()
    this.act(events, cx)
  }

  private keyEvents(key: string, page: PointsPage, point: PointView): PointsEvent[] {
    const step = key === 'right' ? 1 : key === 'left' ? -1 : 0
    const next = page.points[page.at + step]
    if (step !== 0) return next ? [{ type: 'point-show', name: next.name }] : []
    if (key === 'b') return point.before ? [{ type: 'point-flip', isBefore: !page.isBefore }] : []
    const label = { o: 'OK', c: 'Comment' }[key]

    return point.buttons.filter(b => b.label === label).map(b => b.event)
  }

  private back(cx: Context): void {
    cx.stop_propagation()
    this.act([this.comment.isOpen ? { type: 'point-field', name: null } : { type: 'leave-points' }], cx)
  }

  private readonly pictureOf = (path: string): PictureShown =>
    this.link?.pictures.shownOf(path, this.link.page.entry?.machine ?? null) ?? null

  /** Copies the pictures still to come, those the person sees first coming first. */
  private copyPictures(page: PointsPage, cx: Context): void {
    const { link, copying } = this
    if (link === null) return
    const machine = link.page.entry?.machine ?? null
    const now = Date.now()
    for (const path of picturesOf(page)) {
      if (copying.size >= MOST_COPYING) return
      if (copying.has(path) || !link.pictures.isDue(path, machine, now)) continue
      copying.add(path)
      cx.spawn(async own => {
        await link.pictures.copy(path, machine)
        copying.delete(path)
        own.notify()
      })
    }
  }

  /** The stack of pictures as this draw shows it, with those the person may see next ready under it. */
  private artLayers(page: PointsPage, point: PointView, isAtOnce: boolean, cx: Context) {
    const now = Date.now()
    const shown = artOf(point, page.isBefore, this.pictureOf)
    const ahead = artAhead(page, this.pictureOf).filter(a => a.is !== 'loading')
    for (const art of [shown, ...ahead]) this.arts.set(art.key, art)
    this.layers.show(shown.key, now, isAtOnce)
    const { layers, isDrawnAgain } = this.layers.draw(
      ahead.map(a => a.key),
      now,
    )
    const isDrawn = new Set(layers.map(l => l.key))
    for (const key of this.arts.keys()) if (!isDrawn.has(key)) this.arts.delete(key)
    const endsAt = this.layers.endsAt(now)
    if (isDrawnAgain) cx.timer.after(0, own => own.notify())
    else if (endsAt !== null) cx.timer.after(endsAt - now, own => own.notify())

    return { shown, layers: layers.flatMap(({ key, opacity }) => this.layerOf(key, opacity)) }
  }

  private layerOf(key: string, opacity: 0 | 1) {
    const art = this.arts.get(key)

    return art ? [{ art, opacity }] : []
  }

  /** Whether the picture on its way has taken long enough to say so. */
  private isWaitTold(shown: Art, cx: Context): boolean {
    const now = Date.now()
    if (shown.is !== 'loading') this.waiting = null
    else if (this.waiting?.key !== shown.key) {
      this.waiting = { key: shown.key, since: now }
      cx.timer.after(WAIT_TOLD_MS, own => own.notify())
    }

    return this.waiting !== null && now - this.waiting.since >= WAIT_TOLD_MS
  }

  render(cx: Context): Element {
    const { t, zoom } = paintEnvOf(this.herdr.theme(), this.herdr.settings())
    const { page, point, acts, opening } = this
    const paper = flatten(t.background, t.background)
    const root = div()
      .id('points window')
      .relative()
      .size_full()
      .overflow_hidden()
      .bg(paper)
      .key_context(CONTEXT)
      .track_focus(this.focus)
      .on_action(BACK, (_e, own) => this.back(own))
      .on_key_down((e, own) => this.onKey(e, own))
      .on_size_change((_size, own) => own.notify())
    if (page === null || point === null) return root
    this.copyPictures(page, cx)
    this.comment.drawn(cx)
    const isAtOnce = this.link?.isMotionReduced() ?? false
    const viewport = window.viewport_size()
    const layout = layoutOf({ width: viewport.width / zoom, height: viewport.height / zoom }, page)
    const { shown, layers } = this.artLayers(page, point, isAtOnce, cx)
    const isWords = shown.is === 'words'
    const side = page.isBefore && point.before ? point.before : point
    const caption = captionOf(point, isWords ? null : side.text, opening?.line ?? null, layout.caption.width)
    const { unfolded } = this
    const isUnfolded = unfolded?.name === point.name && (unfolded.until === null || unfolded.until > Date.now())
    const fullscreen = this.herdr.window()?.fullscreen === true
    const press = opening && !opening.button.isOut ? acts.press(opening.button) : null
    const band = { page, layout, t, acts, opening, field: this.comment.state, thumbOf: this.thumbOf }

    return root
      .child(pointsArtEl({ layers, layout, t, isAtOnce, isWaitTold: this.isWaitTold(shown, cx), open: press }))
      .child(pointsBandEl(band))
      .child(
        pointsCaptionEl({
          number: point.number,
          name: isWords ? null : point.name,
          caption,
          isWhole: isUnfolded,
          height: isUnfolded && unfolded.until === null ? unfolded.height : null,
          isAtOnce,
          layout,
          t,
          acts,
          measured: (size, own) => this.measured(point.name, size.height / zoom, own),
        }),
      )
      .children(pointsFieldEl(band))
      .child(pointsBarEl(page, fullscreen ? BAR_LEFT.bare : BAR_LEFT.withButtons, inkOver(shown, t), acts))
  }

  private readonly thumbOf = (point: PointView): Art => artOf(point, false, this.pictureOf)

  private measured(name: string, height: number, cx: Context): void {
    const { unfolded } = this
    if (unfolded?.name !== name || unfolded.height === height) return
    this.unfolded = { ...unfolded, height }
    cx.notify()
  }
}

/** The window that this copy of the mod is, or null in a pane. */
export function pointsWindowOf(herdr: Host, cx: Context): PointsWindow | null {
  const { points, overlay } = (herdr.props() ?? {}) as Record<string, unknown>
  const isWindow = typeof points === 'string' && typeof overlay === 'string'

  return isWindow ? new PointsWindow(herdr, { name: points, overlay }, cx) : null
}
