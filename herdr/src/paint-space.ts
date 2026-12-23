import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import { isOpenRow } from './blocks'
import type { Block, RowBlock } from './blocks'
import type { RowMotion } from './motion'
import { TEXT_PILL_PAD_X } from './paint-theme'
import type { Paint } from './paint-theme'
import { firstLineAt, padOf, spacesOf } from './paint-gaps'
import type { Space } from './paint-gaps'
import type { ListPart } from './near-view'
import { isCopyId, panelId, prHeadId, restId, titleId, widestAgeKey, widestWordKey } from './heights'
import { PR_TAIL_PARTS, prStatusHeight, prTailHeight, prTailId } from './pr-status'
import { heldLineDrop, lineRise } from './held-line'
import { addedRise, droppedDrop } from './body-lines'
import { warningBoxId, warningRise } from './warning-line'
import { underId } from './under-line'
import { shortTitleOf } from './title-cut'
import { NEXT_FRAME_MS, shutTo } from './block-glide'
import { feedsOf, strokeFadesOf } from './paint-stroke-fades'
import { contentStrokeEls, insetOf, joinedStarts, spaceColumnEl } from './paint-strokes'
import { passingOf, runsIn } from './stroke-columns'
import { enterDelayMs } from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { AT_ONCE_SPRING } from './unseen-space'
import { goingEl, stillEl } from './paint-parts'
import { boxFadeOf } from './paint-box-fade'
import type { BlockSwapMotion } from './block-swap'
import { kindFadeEl } from './paint-kind-fade'
import { highlightOf } from './paint-highlight'

/** Springs later changes of an element's height, or takes them within a frame when `isAtOnce`. */
const springHeight = <E extends Element>(el: E, isAtOnce: boolean): E =>
  el.spring('height', isAtOnce ? AT_ONCE_SPRING : HEIGHT_SPRING)

/** Whether block `id`'s boxes shut at once (`UnseenSpace`). */
const shutsAtOnce = (id: string, p: Paint): boolean => p.motion.get(id)?.box === 'shut' && p.unseen.isAtOnce(id)

/** A box whose height spring is always declared, at `height`, or at its content's height when undefined. */
export const springBox = (id: string, height: number | undefined, isAtOnce = false): Element =>
  springHeight(
    v_flex()
      .id(id)
      .flex_none()
      .overflow_hidden()
      .when(height !== undefined, e => e.h(height ?? 0)),
    isAtOnce,
  )

/** Content that reports its size under `key`. */
export const sizeEl = (key: string, p: Paint, el: Element, name = key): Element =>
  div().id(`size ${name}`).flex_none().on_size_change(p.sizeReport(key)).child(el)

/**
 * Content in a box at its measured height, as the tab bar or the banners above the list. When the content changes
 * height, as a banner goes, the box keeps its old height for the draw that measures the new one, then springs to it. In
 * a draw that takes heights at once, and always for content whose height follows the pane's, the box takes its
 * content's height.
 */
export function fitEl(key: string, p: Paint, el: Element, isPaneSized = false): Element {
  const height = isPaneSized || p.isAtOnce(key) ? undefined : p.heights.get(key)

  return springBox(`fit ${key}`, height)
    .mx(-TEXT_PILL_PAD_X)
    .px(TEXT_PILL_PAD_X)
    .child(sizeEl(key, p, el))
}

/**
 * The height a row's title box moves to: the title's measured height while the row is open or holds its height, which
 * is undefined until its first measure, and never under the height its short form rests at. Else that height, which
 * is undefined until the whole title is measured (`shortTitleOf`), or its measure in the draw after a page formed.
 */
const titleHeightOf = (r: RowBlock, p: Paint): number | undefined => {
  const m = p.motion.get(r.id)
  const rest = shortTitleOf(r, m?.swap?.from ?? null, p.heights).height
  const measured = p.heights.get(titleId(r.id))
  if (!isOpenRow(r) && m?.isHeightHeld !== true) return p.heights.wasForming ? (measured ?? rest) : rest

  return measured === undefined || rest === undefined ? measured : Math.max(measured, rest)
}

/**
 * A row's title in a box whose height springs to `titleHeightOf`. The box clips, `TEXT_PILL_PAD_X` past the line on each
 * side so the open title's pill is whole when nothing follows the title on its line. An opening title fades to its wrapped
 * form once its box comes to rest, and a closing title fades to its closed form while its box holds, before the box shrinks
 * (`stepTitle`). In a draw that takes heights at once, the title box takes its content's height, as the row's box
 * does, unless the title of a row that is not open is moving between its forms, whose box holds the move's height.
 */
export function titleEl(r: RowBlock, p: Paint, el: Element): Element {
  const key = titleId(r.id)
  const isTitleMoving = (p.motion.get(r.id)?.title ?? null) !== null
  const isTakenAtOnce = p.isAtOnce(key) && (isOpenRow(r) || !isTitleMoving)
  const height = isTakenAtOnce ? undefined : titleHeightOf(r, p)

  return springBox(`fit ${key}`, height)
    .mx(-TEXT_PILL_PAD_X)
    .px(TEXT_PILL_PAD_X)
    .child(sizeEl(key, p, el))
}

/**
 * The height a block's content box moves to: its measured height, less a closing row's panel while `isPanelLeftOut`.
 * A row's height is its padding, its title's and the rest's, each measured on its own, so the row's box springs in step
 * with its title's box. A PR's is its title's, its status line box's and the lines' under it, so its box springs in step
 * with its status line's box. A block that changed kind takes its former form's height until its new form measures, so its
 * box glides between the two. Undefined until the block's first measure.
 */
function fitHeight(b: Block, m: RowMotion | undefined, p: Paint): number | undefined {
  const id = b.id
  const panel = m?.isPanelLeftOut ? (p.heights.get(panelId(id)) ?? 0) : 0
  const former = () => (m?.former ? fitHeight(m.former, undefined, p) : undefined)
  if (b.kind === 'pr') {
    const head = p.heights.get(prHeadId(id))
    const status = p.heights.get(underId(id))
    const tail = PR_TAIL_PARTS.map(part => prTailHeight(b, part, m, p) ?? p.heights.get(prTailId(part, id)))
    const warning = p.heights.get(warningBoxId(id))
    if (head === undefined || status === undefined || warning === undefined || tail.some(h => h === undefined))
      return former()
    const lines = tail.reduce((sum: number, h) => sum + (h ?? 0), warning + warningRise(b, m, p))

    return head + (prStatusHeight(b, m, p) ?? status) + lines
  }
  if (b.kind !== 'row') {
    const formKey = m?.blockSwap?.formKey ?? null
    const measured = p.heights.get(formKey ?? id) ?? (formKey !== null ? m?.blockSwap?.fromHeight : undefined)

    return measured === undefined ? former() : measured - panel + warningRise(b, m, p)
  }
  const title = titleHeightOf(b, p)
  const rest = p.heights.get(restId(id))

  if (title === undefined || rest === undefined) return former()

  const rise = lineRise(b, p.now, p.heights) + addedRise(b, p.now, p.heights) + warningRise(b, m, p)

  const drop = heldLineDrop(b, p.now, p.heights) + droppedDrop(b, p.now, p.heights)

  return 2 * padOf(b) + title + rest - panel - drop + rise
}

/**
 * A block's content box. Its height springs to none while the block's box is shut, and to the content's measured
 * height while it is open or at rest, so a change of content glides as the block enters, leaves or changes. In a draw
 * that takes heights at once, and at rest for content whose height follows the pane's, the box takes its content's
 * height. A selected row's highlight draws as `highlightOf` says. A copy keeps the boxes its block had, but measures in
 * an element of its own, since gpui-kit reports a size only when it changes.
 */
function contentEl(
  b: Block,
  m: RowMotion | undefined,
  p: Paint,
  el: Element,
  strokes: Element[],
  fade: (e: Element, id?: string) => Element,
  isSelectionTaken: boolean,
  copy: Element | null,
): Element {
  const id = b.id
  const isRow = b.kind === 'row'
  const formKey = m?.blockSwap?.formKey ?? null
  const sizeName = isCopyId(id) ? id : (m?.springId ?? id)
  const highlight = highlightOf(b, m, p, sizeName, fade, isSelectionTaken)

  return highlight
    .box(springBox(contentBoxId(id, m), contentBoxHeight(b, m, fitHeight(b, m, p), p), shutsAtOnce(id, p)))
    .when(strokes.length > 0 || highlight.layers.length > 0 || copy !== null, e => e.relative())
    .children(highlight.layers)
    .child(isRow ? el : sizeEl(id, p, formKey !== null ? sizeEl(formKey, p, el) : el, sizeName))
    .children(strokes)
    .children(copy === null ? [] : [copy])
}

/** Out of sight of the content box, which clips, so a copy there is never seen and takes no click. */
const OUT_OF_SIGHT = -100_000

/**
 * Block `b`'s hidden copy while its lines hold (`ReflowHold`), drawn by `el` at the place they move to, in a box that
 * wraps as the block's drawing, named `drawing`, will. It measures its height, which its content box opens to.
 */
function reflowCopyEl(b: Block, drawing: string, el: (b: Block, p: Paint) => Element, p: Paint): Element | null {
  const copy = p.reflow.copyOf(b)
  if (copy === null) return null

  return div()
    .id(copy.key)
    .absolute()
    .top(OUT_OF_SIGHT)
    .left(0)
    .w_full()
    .on_size_change(p.sizeReport(copy.key))
    .child(
      v_flex()
        .pr(copy.paint.insets.wrapOf(drawing, insetOf(b, copy.paint), p.now))
        .child(el(b, copy.paint)),
    )
}

/** The name of the box block `id`'s content sits in, whose height springs. */
export const contentBoxId = (id: string, m: RowMotion | undefined): string => `fit ${m?.springId ?? id}`

/**
 * The height block `b`'s content box springs to in this draw, as `contentEl` says, or undefined for its content's, as
 * when it was left out and has no measured height. `measured` is its `fitHeight`. It is never under the height its lines rewrap to as they move (`ReflowHold`).
 */
function contentBoxHeight(
  b: Block,
  m: RowMotion | undefined,
  measured: number | undefined,
  p: Paint,
): number | undefined {
  const isAtOnce = b.kind === 'row' ? p.isAtOnce(titleId(b.id)) || p.isAtOnce(restId(b.id)) : p.isAtOnce(b.id)
  const atRest = isAtOnce || b.kind === 'empty' ? undefined : measured
  const isOpeningFromNone = m?.box === 'open' && !isAtOnce && !p.wasLeftOut(b.id)
  const height = m?.box === 'shut' ? 0 : isOpeningFromNone ? (measured ?? 0) : atRest
  const floor = m?.box === 'shut' ? undefined : p.reflow.floorOf(b.id, p)

  return height === undefined || floor === undefined ? height : Math.max(height, floor)
}

/**
 * A block's space, as a box whose height springs, so a change of the space glides from where it is drawn. In a draw
 * that takes heights at once, it takes its height from padding, which sets no target to spring from. The columns that
 * run on into the block draw across the whole box, at the height it is drawn.
 */
function spaceEl(s: Space, p: Paint, columns: Element[]): Element {
  const id = `space ${p.motion.get(s.block.id)?.springId ?? s.block.id}`
  const box = springHeight(div().id(id).flex_none(), shutsAtOnce(s.block.id, p))
    .when(columns.length > 0, e => e.relative())
    .children(columns)

  return p.isAtOnce(id) ? box.pt(s.above) : box.h(s.above)
}

/**
 * The boxes of a block that moves out of sight, with nothing in them, under the names `spacedEls` gives them, so the
 * blocks under it glide and its content can come back mid-move. `height` is how tall its content opens.
 */
function emptyBoxEl(s: Space, height: number, p: Paint): Element {
  const b = s.block
  const m = p.motion.get(b.id)
  keepRowWidths(b.id, p)

  return v_flex()
    .id(`box ${m?.springId ?? b.id}`)
    .flex_none()
    .child(spaceEl(s, p, []))
    .child(springBox(contentBoxId(b.id, m), m?.box === 'shut' ? 0 : height, shutsAtOnce(b.id, p)))
}

/** Half of a banner's border: the most a banner's box may still hide as its new form starts to fade in. */
const BANNER_SLACK_PX = 0.5

/**
 * The heights a block that changes whole fades between (`kindFadeEl`): its new form's, once measured, the height its box
 * springs from, and when that box took its aim. A block that keeps its kind measures its new form under the swap's
 * `formKey` and springs from the height the swap kept, since its own key still holds its former form's height. A banner
 * ends in its border, so its new form waits until its box shows the border.
 */
function kindSizeOf(b: Block, m: RowMotion, s: BlockSwapMotion, p: Paint) {
  const height = s.isOut
    ? undefined
    : s.formKey !== null
      ? p.heights.get(s.formKey)
      : fitHeight(b, { ...m, former: null }, p)
  const from = (s.formKey !== null ? s.fromHeight : fitHeight(s.from, undefined, p)) ?? height

  const slackPx = b.kind === 'banner' ? BANNER_SLACK_PX : undefined

  return { height, from, boxAt: p.boxes.at(contentBoxId(b.id, m)) ?? p.now, slackPx }
}

/**
 * Each block in a box that never shrinks, with its space above it. Every distance that can change is the height of a
 * box whose spring is declared in every draw: the space, and the content. So a move that starts while another glides
 * starts where each box is drawn. A block that enters or leaves also fades its own drawing: out while its space holds,
 * and in once its space is nearly open. Its connectors fade with it, and so does a column that joins it to a block that
 * stays, so no connector shows while what it joins does not (`strokeFadesOf`). A column that runs on past it between
 * two blocks that stay does not fade. Blocks that enter together and share a column start to fade in together, counting
 * a box that opens a draw later (`joinedStarts`), so the column never shows beside one still hidden. The fade and slide
 * go on a box named for the block, since gpui-kit keys a transition to its element's identity, and an element with no
 * id takes its place in the tree as its identity, which shifts as blocks enter or leave above it. The list scrolls in a
 * box of fixed height, and a block that could shrink loses its space, or the end of its text, whenever the list
 * overflows. A list with `partsOf` draws a plain space for the blocks it leaves out, and only the
 * boxes of the ones that move out of sight.
 */
export function spacedEls(shown: Block[], paint: Paint, el: (b: Block, p: Paint) => Element): Element[] {
  const { blocks, p } = paint.reflow.begin(shown, paint)
  const targets = new Map(shown.map(b => [b.id, b]))
  const isShut = (b: Block) => p.motion.get(b.id)?.box === 'shut'
  const heldForm = (b: Block) => {
    const m = p.motion.get(b.id)
    if (!m?.former) return b
    const isNewFormUnmeasured = fitHeight(b, { ...m, former: null }, p) === undefined

    return isNewFormUnmeasured ? m.former : b
  }
  const spaces = spacesOf(blocks, isShut, heldForm)
  const drawn = spaces.map(s => s.block)
  const passing = passingOf(drawn, isShut)
  p.unseen.close(new Set([...p.motion].flatMap(([id, m]) => (m.state === 'leaving' && m.box === 'shut' ? [id] : []))))
  const heights = drawn.map(b => fitHeight(b, p.motion.get(b.id), p))
  const aims = drawn.map((b, i) => {
    const m = p.motion.get(b.id)
    const height = heights[i]
    const start = m?.waitsForSpace && height !== undefined ? shutTo(height, m.shutForMs) : undefined
    return p.boxes.aimedAt(contentBoxId(b.id, m), contentBoxHeight(b, m, height, p), p.now, start, shutsAtOnce(b.id, p))
  })
  p.reflow.settle(
    drawn.map((b, i) => {
      const m = p.motion.get(b.id)
      return { block: b, fit: heights[i], box: contentBoxId(b.id, m), isShut: m?.box === 'shut' }
    }),
    p,
  )
  const starts = drawn.map((b, i) => {
    const m = p.motion.get(b.id)
    const height = heights[i]
    if (!m?.waitsForSpace || height === undefined) return null
    const opensNextDraw = m.state === 'entering' && m.isStart && m.box === 'shut'
    const opensAt = opensNextDraw ? p.now + NEXT_FRAME_MS : m.box === 'shut' ? p.now : (aims[i] ?? p.now)

    const from = m.box === 'open' ? p.boxes.fromOf(contentBoxId(b.id, m)) : undefined
    return opensAt + enterDelayMs(height, from ?? shutTo(height, m.shutForMs))
  })
  const moves = drawn.map(b => {
    const m = p.motion.get(b.id)
    const isMoving = m?.box != null
    const isLeaving = m?.state === 'leaving'

    return {
      isMoving,
      isLeaving: isMoving && isLeaving,
      isShut: m?.box === 'shut',
      isGone: isMoving && isLeaving && m.box === 'shut',
      isHiding: isMoving && (isLeaving || m.waitsForSpace),
      was: m?.reshapedFrom ?? null,
      reshapesTo: m?.reshapesTo ?? null,
    }
  })
  const startsAt = joinedStarts(
    drawn,
    passing,
    starts,
    moves.map(move => move.isGone),
  )
  const looks = drawn.map((b, i) => boxFadeOf(b, p.motion.get(b.id), heights[i] !== undefined, startsAt[i] ?? null, p))
  const strokeFades = strokeFadesOf(
    drawn,
    passing,
    moves,
    looks.map(l => l.fade),
    opacity => (e, id) => stillEl(e, id, opacity, p),
    (e, id, otherwise, isFollowing) => goingEl(e, id, p, x => otherwise(x, id), isFollowing),
  )
  const feeds = feedsOf(drawn, moves)
  const items = spaces.map((s, i) => ({ ...s, height: heights[i], isSettled: p.heights.isSettled(s.block.id) }))
  const parts: ListPart[] = p.partsOf ? p.partsOf(items) : items.map((_, index) => ({ is: 'block', index }))
  p.unseen.drew(items, parts)
  const isSelectionTaken = drawn.some(b => b.kind === 'row' && b.isSelected && p.motion.get(b.id)?.state !== 'leaving')

  return parts.map(part => {
    if (part.is === 'space') {
      for (const id of part.ids) keepRowWidths(id, p)
      return div().id(`left out ${part.ids[0]}`).flex_none().h(part.height)
    }
    const i = part.index
    const s = spaces[i]
    if (s && part.is === 'box') return emptyBoxEl(s, heights[i] ?? part.height, p)
    const look = looks[i]
    const f = strokeFades[i]
    if (!s || !look || !f) throw new Error(`no look for block ${i}`)
    const b = s.block
    const own: Paint = { ...p, sizeReport: (sizeKey, isWidthDrawn) => p.sizeReport(sizeKey, isWidthDrawn, b.id) }
    const passes = passing[i] ?? []
    const comesIn = runsIn(b)
    const intoSpace = [...comesIn, ...passes.filter(c => !comesIn.some(o => o.depth === c.depth))]
    const { m, fade, slide } = look
    const key = m?.springId ?? b.id
    const inset = insetOf(b, p)
    const drawn = v_flex()
      .id(`drawing ${key}`)
      .relative()
      .left(inset)
      .spring('left', HEIGHT_SPRING)
      .pr(p.insets.wrapOf(`drawing ${key}`, inset, p.now))
      .child(el(b, own))
    const swap = m?.blockSwap ?? null
    const isKindFaded =
      m !== undefined && swap !== null && swap.parts === null && (!m.box || (m.isShown && m.state !== 'leaving'))
    const boxFadesAt = m?.box === 'open' && m.waitsForSpace ? (startsAt[i] ?? null) : undefined
    const drawing = isKindFaded ? kindFadeEl(drawn, key, swap, kindSizeOf(b, m, swap, p), boxFadesAt, p) : fade(drawn)

    return v_flex()
      .id(`box ${key}`)
      .flex_none()
      .child(
        spaceEl(
          s,
          p,
          intoSpace.map(c => spaceColumnEl(key, b, c, f, p)),
        ),
      )
      .child(
        contentEl(
          b,
          m,
          own,
          slide(drawing),
          contentStrokeEls(key, b, Math.round(firstLineAt(b)), p, f, passes, feeds[i] ?? []),
          fade,
          isSelectionTaken,
          reflowCopyEl(targets.get(b.id) ?? b, `drawing ${key}`, el, p),
        ),
      )
  })
}

/**
 * Keeps the widths a row left out of this draw measured, so its age takes its place at once when it comes back. A size
 * no draw reads is forgotten.
 */
function keepRowWidths(id: string, p: Paint): void {
  p.heights.widthOf(widestWordKey(id))
  p.heights.widthOf(widestAgeKey(id))
}
