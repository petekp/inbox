import { div, image } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { Textarea, h_flex, v_flex } from 'gpui-base'
import type { TextareaState } from 'gpui-base'
import type { PointsPage, PointView } from '../../core/view/points-page'
import { badgeEl, pillEl } from './paint-points-parts'
import type { Color, Ink, PointsActs } from './paint-points-parts'
import { colorOf, flatten, mixInto } from './paint-theme'
import type { Theme } from './paint-theme'
import { coverOf, isTall, thumbWords } from './points-art'
import type { Art } from './points-art'
import { BAND_EDGE, FIELD_H, OPEN_MAX_W, PILL_H, RING, THUMB_GAP } from './points-layout'
import type { PointsLayout } from './points-layout'
import type { PointOpening } from './points-out'

export type PointsBand = {
  page: PointsPage
  layout: PointsLayout
  t: Theme
  acts: PointsActs
  opening: PointOpening | null
  /** The open comment field, or null. */
  field: TextareaState | null
  thumbOf: (point: PointView) => Art
}

/** How far the points not on screen fade back in the strip. */
const OTHER_OPACITY = 0.8
const THUMB_EDGE = 0.14

const MARKS: Record<
  NonNullable<PointView['mark']>,
  { sign: string; tone: 'success' | 'notice' | 'needsYou'; says: string }
> = {
  ok: { sign: '✓', tone: 'success', says: 'OK' },
  comment: { sign: '↳', tone: 'notice', says: 'commented' },
  changed: { sign: '•', tone: 'needsYou', says: 'changed since' },
}

/** What a thumb holds: the point's small picture, cut to its shape, or the first words of its name. */
function thumbInnerEl(art: Art, name: string, box: { width: number; height: number }, t: Theme): Element {
  if (art.is === 'picture' && !(art.picture.size && isTall(art.picture.size))) {
    const { small, size, edge } = art.picture
    const place = size === null ? { left: 0, top: 0, ...box } : coverOf(size, box)

    return div()
      .size_full()
      .bg((edge ?? t.background) as Color)
      .child(
        image(small)
          .absolute()
          .left(place.left - 1)
          .top(place.top - 1)
          .w(place.width)
          .h(place.height),
      )
  }

  const words = thumbWords(art.is === 'loading' ? '' : name, box)

  return div()
    .size_full()
    .bg(flatten(t.raised, t.background))
    .p(words.pad)
    .overflow_hidden()
    .text_size(words.size)
    .line_height(`${words.line}px`)
    .text_color(t.foreground)
    .whitespace_nowrap()
    .children(words.lines.map(line => div().child(line)))
}

function thumbEl(point: PointView, i: number, band: PointsBand, box: { width: number; height: number }): Element {
  const { page, t, acts, thumbOf } = band
  const isShown = i === page.at
  const mark = point.mark === null ? null : MARKS[point.mark]
  const says = [point.number === null ? null : `Point ${point.number}`, point.name, mark?.says ?? null]
  const label = says.filter(s => s !== null).join(', ')

  const ringed = div()
    .p(RING.gap)
    .border_2()
    .border_color(isShown ? t.foreground : t.background)
    .rounded(9)
    .child(
      div()
        .id(`thumb picture ${point.name}`)
        .relative()
        .w(box.width)
        .h(box.height)
        .rounded(5)
        .overflow_hidden()
        .border_1()
        .border_color(mixInto(t.foreground, t.background, THUMB_EDGE))
        .opacity(isShown ? 1 : OTHER_OPACITY)
        .hover(s => s.opacity(1))
        .child(thumbInnerEl(thumbOf(point), point.name, box, t)),
    )

  return div()
    .id(`thumb ${point.name}`)
    .relative()
    .flex_none()
    .accessibility_label(label)
    .tooltip(point.name)
    .child(ringed)
    .when(mark !== null, e => (mark ? e.child(badgeEl(mark.sign, colorOf(t, mark.tone), t.background)) : e))
    .on_click(acts.on([{ type: 'point-show', name: point.name }]))
}

const stripEl = (band: PointsBand, box: { width: number; height: number }): Element =>
  h_flex()
    .absolute()
    .left(band.layout.middle.left)
    .bottom(band.layout.middle.bottom)
    .w(band.layout.middle.width)
    .h(band.layout.middle.height)
    .items_center()
    .justify_center()
    .gap(THUMB_GAP)
    .children(band.page.points.map((p, i) => thumbEl(p, i, band, box)))

/** The comment field, with Done in it. It grows upward over the picture, which stays where it is. */
const fieldEl = (state: TextareaState, { layout, t, acts }: PointsBand): Element =>
  h_flex()
    .id('points comment')
    .absolute()
    .left(layout.field.left)
    .bottom(layout.field.bottom)
    .w(layout.field.width)
    .min_h(FIELD_H)
    .items_end()
    .rounded(10)
    .border_1()
    .border_color(t.input)
    .bg(flatten(t.raised, t.background))
    .text_size(14)
    .line_height('20px')
    .child(div().flex_1().min_w(0).pl(14).pr(8).py(9).child(Textarea.new(state).w_full()))
    .child(
      div()
        .flex_none()
        .p(4)
        .child(
          pillEl(
            {
              id: 'points done',
              label: 'Done',
              tip: 'Done (Enter)',
              isFilled: true,
              press: acts.on([{ type: 'point-comment-done' }]),
            },
            { ink: t.foreground, paper: flatten(t.raised, t.background) },
          ),
        ),
    )

/** The two sides of a point the agent changed, or gave an earlier picture of. */
function sidesEl({ page, t, acts }: PointsBand): Element {
  const sideEl = (label: string, isBefore: boolean) => {
    const isShown = page.isBefore === isBefore

    return h_flex()
      .id(`points ${label}`)
      .h(PILL_H - 6)
      .px(11)
      .items_center()
      .rounded((PILL_H - 6) / 2)
      .text_size(13)
      .font_weight(500)
      .text_color(isShown ? t.background : t.foreground)
      .when(isShown, e => e.bg(t.foreground))
      .when(!isShown, e => e.hover(s => s.bg(t.hover)))
      .accessibility_label(label)
      .tooltip(`${label} (B)`)
      .child(label)
      .on_click(acts.on([{ type: 'point-flip', isBefore }], 'sides'))
  }

  return h_flex()
    .flex_none()
    .h(PILL_H)
    .px(2)
    .items_center()
    .rounded(PILL_H / 2)
    .border_1()
    .border_color(t.input)
    .child(sideEl('Before', true))
    .child(sideEl('After', false))
}

function answersEl({ page, t, acts }: PointsBand, inks: Ink): Element[] {
  const point = page.points[page.at]
  if (!point) return []

  return point.buttons.map(({ label, isOn, event }) => {
    const isOk = label === 'OK'
    if (isOk) {
      const green = { ink: colorOf(t, 'success'), paper: inks.paper }
      const pill = { id: 'points ok', label: isOn ? '✓ OK' : 'OK', tip: 'OK (O)', press: acts.on([event]) }

      return div()
        .flex_none()
        .child(pillEl(pill, isOn ? green : inks).min_w(64))
    }

    return pillEl({ id: 'points say', label, tip: 'Comment (C)', isPlain: true, isOn, press: acts.on([event]) }, inks)
  })
}

/** The band under the picture: the strip of points or the open comment field, and the controls. */
export function pointsBandEl(band: PointsBand): Element {
  const { page, layout, t, acts, opening, field } = band
  const { controls, thumb } = layout
  const inks: Ink = { ink: t.foreground, paper: flatten(t.background, t.background) }
  const hasSides = Boolean(page.points[page.at]?.before)

  return v_flex()
    .id('points band')
    .absolute()
    .left(0)
    .bottom(0)
    .w_full()
    .h(layout.bandHeight)
    .bg(inks.paper)
    .when(field === null && thumb !== null, e => (thumb ? e.child(stripEl(band, thumb)) : e))
    .child(
      h_flex()
        .absolute()
        .right(BAND_EDGE)
        .bottom(controls.bottom)
        .w(controls.width)
        .h(controls.height)
        .items_center()
        .justify_end()
        .gap(8)
        .when(hasSides, e => e.child(sidesEl(band)))
        .when(opening !== null, e =>
          opening
            ? e.child(
                div()
                  .flex_none()
                  .max_w(OPEN_MAX_W)
                  .child(
                    pillEl(
                      {
                        id: 'points open',
                        label: opening.button.label,
                        press: opening.button.isOut ? null : acts.press(opening.button),
                      },
                      inks,
                    ),
                  ),
              )
            : e,
        )
        .children(answersEl(band, inks)),
    )
}

/** The open comment field, over the picture and the band. */
export const pointsFieldEl = (band: PointsBand): Element[] => (band.field ? [fieldEl(band.field, band)] : [])
