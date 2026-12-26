import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import { isKeyStop, isOpenRow } from './blocks'
import type { Block, RowBlock } from './blocks'
import type { RowMotion } from './motion'
import { TEXT_PILL_PAD_X } from './paint-theme'
import type { Paint } from './paint-theme'
import { firstLineAt, spacesOf } from './paint-gaps'
import type { Space } from './paint-gaps'
import type { ListPart } from './near-view'
import type { PageRow, PageWork } from './paint-steps'
import { rowMark } from './paint-row-mark'
import { isCopyId, titleId } from './heights'
import { contentBoxHeight, contentBoxId, fitHeight, kindSizeOf, titleHeightOf } from './box-heights'
import { workOutTitle } from './title-cut'
import { titleLineWidth } from './row-width'
import { timeEndsAt } from './time-left'
import { NEXT_FRAME_MS, shutTo } from './block-glide'
import { feedsOf, strokeFadesOf, strokeMovesOf, workedOut } from './paint-stroke-fades'
import { contentStrokeEls, insetOf, joinedStarts, spaceColumnEl } from './paint-strokes'
import { passingOf, runsIn } from './stroke-columns'
import { enterDelayMs } from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { AT_ONCE_SPRING, type UnseenSpace } from './unseen-space'
import { goingEl, stillEl } from './paint-parts'
import { boxFadeOf } from './paint-box-fade'
import { kindFadeEl } from './paint-kind-fade'
import { highlightOf } from './paint-highlight'
import { frameEls, frameEndEls, isCardStart } from './paint-frame'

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
  frame: Element[],
): Element {
  const id = b.id
  const isRow = b.kind === 'row'
  const formKey = m?.blockSwap?.formKey ?? null
  const sizeName = isCopyId(id) ? id : (m?.springId ?? id)
  const highlight = highlightOf(b, m, p, sizeName, fade, isSelectionTaken)

  return highlight
    .box(springBox(contentBoxId(id, m), contentBoxHeight(b, m, fitHeight(b, m, p), p), shutsAtOnce(id, p)))
    .when(frame.length + strokes.length + highlight.layers.length > 0 || copy !== null, e => e.relative())
    .children(frame)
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
 * The boxes of a block that moves out of sight, with only its connectors in them, under the names `spacedRows` gives
 * them, so the blocks under it glide and its content can come back mid-move. A box passes through the window while the
 * ones above it are still short, so a column that runs past it stays whole. `height` is how tall its content opens.
 */
function emptyBoxEl(s: Space, height: number, p: Paint, columns: Element[], strokes: Element[]): Element {
  const b = s.block
  const m = p.motion.get(b.id)

  return v_flex()
    .id(`box ${m?.springId ?? b.id}`)
    .flex_none()
    .child(spaceEl(s, p, columns))
    .child(
      springBox(contentBoxId(b.id, m), m?.box === 'shut' ? 0 : height, shutsAtOnce(b.id, p))
        .when(strokes.length > 0, e => e.relative())
        .children(strokes),
    )
}

/** How many heights one part of a page's step reads. All of a long list's take a quarter of the step. */
const HEIGHTS_PER_PART = 40

/**
 * A list's rows, and what gives them again for where the list is scrolled by then and the sizes its blocks reported,
 * with nothing else worked out anew.
 */
type SpacedRows = { rows: PageRow[]; pickAgain: (unseen: UnseenSpace) => PageWork<PageRow[]> }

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
export function* spacedRows(shown: Block[], paint: Paint, el: (b: Block, p: Paint) => Element): PageWork<SpacedRows> {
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
  yield
  p.unseen.close(new Set([...p.motion].flatMap(([id, m]) => (m.state === 'leaving' && m.box === 'shut' ? [id] : []))))
  const heights: (number | undefined)[] = []
  for (const b of drawn) {
    if (heights.length % HEIGHTS_PER_PART === 0) yield
    heights.push(fitHeight(b, p.motion.get(b.id), p))
  }
  yield
  const aimAt = (b: Block, height: number | undefined) => {
    const m = p.motion.get(b.id)
    const start = m?.waitsForSpace && height !== undefined ? shutTo(height, m.shutForMs) : undefined
    return p.boxes.aimedAt(contentBoxId(b.id, m), contentBoxHeight(b, m, height, p), p.now, start, shutsAtOnce(b.id, p))
  }
  const aims = drawn.map((b, i) => aimAt(b, heights[i]))
  yield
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
  yield
  const moves = strokeMovesOf(drawn, p.motion)
  const startsAt = joinedStarts(
    drawn,
    passing,
    starts,
    moves.map(move => move.isGone),
  )
  const looks = drawn.map((b, i) => boxFadeOf(b, p.motion.get(b.id), heights[i] !== undefined, startsAt[i] ?? null, p))
  yield
  const strokeFades = strokeFadesOf(
    drawn,
    passing,
    moves,
    looks.map(l => l.fade),
    opacity => (e, id) => stillEl(e, id, opacity, p),
    (e, id, otherwise, isFollowing) => goingEl(e, id, p, x => otherwise(x, id), isFollowing),
  )
  yield
  const feeds = feedsOf(drawn, moves)
  const itemsBy = (isSettled: (id: string) => boolean) =>
    spaces.map((s, i) => ({
      ...s,
      height: heights[i],
      isSettled: isSettled(s.block.id),
      isPanelLeftOut: p.motion.get(s.block.id)?.isPanelLeftOut ?? false,
    }))
  let items = itemsBy(id => p.heights.isSettled(id))
  const isSelectionTaken = drawn.some(b => isKeyStop(b) && b.isSelected && p.motion.get(b.id)?.state !== 'leaving')

  /** What draws a part. The function this gives runs in the row's own draw, and the rest here, in the page's step. */
  const drawOf = (part: ListPart): (() => Element) => {
    if (part.is === 'space') return () => div().id(`left out ${part.ids[0]}`).flex_none().h(part.height)
    const i = part.index
    const s = spaces[i]
    const look = looks[i]
    const fades = strokeFades[i]
    if (!s || !look || !fades) throw new Error(`no look for block ${i}`)
    const b = s.block
    if (b.kind === 'row' && part.is === 'block') workOutTitle(b, p.motion.get(b.id), p.heights, titleLineWidth(b, p))
    const passes = passing[i] ?? []
    const fed = feeds[i] ?? []
    const f = workedOut(fades, b, passes, fed)
    const comesIn = runsIn(b)
    const { wasLeftOut } = p
    const intoSpace = [...comesIn, ...passes.filter(c => !comesIn.some(o => o.depth === c.depth))]
    const spaceColumns = (key: string) => intoSpace.map(c => spaceColumnEl(key, b, c, f, p))
    const lineAt = Math.round(firstLineAt(b))
    const cardLook = b.cardId ? looks[drawn.findIndex(x => x.id === b.cardId)] : undefined
    const { fade: frameFade } = cardLook ?? look
    const frame = b.cardId
      ? (part: 'space' | 'content', key: string) =>
          frameEls(b, part, key, p).map(e => frameFade(e, `frame ${part} ${key}`))
      : () => []
    const frameEnd = (key: string) => frameEndEls(b, key, p).map(e => frameFade(e, `frame end ${key}`))
    const isStart = isCardStart(b)
    const isEnd = b.kind === 'cardEnd'
    /** What draws over the content: its connectors, and on a card's first block the top of the frame. */
    const over = (key: string) => [
      ...contentStrokeEls(key, b, lineAt, p, f, passes, fed),
      ...(isStart ? frameEnd(key) : []),
    ]
    if (part.is === 'box') {
      const key = look.m?.springId ?? b.id
      const columns = () => [...frame('space', key), ...spaceColumns(key)]
      return () => {
        const box = emptyBoxEl(s, heights[i] ?? part.height, p, columns(), [...frame('content', key), ...over(key)])
        return isEnd ? box.relative().children(frameEnd(key)) : box
      }
    }
    return () => {
      const own: Paint = {
        ...p,
        wasLeftOut,
        sizeReport: (sizeKey, isWidthDrawn) => p.sizeReport(sizeKey, isWidthDrawn, b.id),
      }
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

      const box = v_flex()
        .id(`box ${key}`)
        .flex_none()
        .child(spaceEl(s, p, [...frame('space', key), ...spaceColumns(key)]))
        .child(
          contentEl(
            b,
            m,
            own,
            slide(drawing),
            over(key),
            fade,
            isSelectionTaken,
            reflowCopyEl(targets.get(b.id) ?? b, `drawing ${key}`, el, p),
            frame('content', key),
          ),
        )

      return isEnd ? box.relative().children(frameEnd(key)) : box
    }
  }
  const keyOf = (part: ListPart): string => {
    if (part.is === 'space') return `left out ${part.ids[0]}`
    const id = drawn[part.index]?.id ?? ''
    return `box ${p.motion.get(id)?.springId ?? id}`
  }

  const blockOf = (part: ListPart) => (part.is === 'block' ? drawn[part.index] : undefined)
  const leftOutBy = (part: ListPart): readonly string[] =>
    part.is === 'space' ? part.ids : part.is === 'box' ? [drawn[part.index]?.id ?? ''] : []

  let last: ReadonlyMap<number, PageRow> = new Map()
  const pick = function* (unseen: UnseenSpace, isStale: (id: string) => boolean): PageWork<PageRow[]> {
    const parts: ListPart[] = p.partsOf ? p.partsOf(items) : items.map((_, index) => ({ is: 'block', index }))
    unseen.drew(items, parts)
    p.heights.leaveOut(parts.flatMap(leftOutBy))
    const blockRows = new Map<number, PageRow>()
    const rows: PageRow[] = []
    for (const part of parts) {
      yield
      const block = blockOf(part)
      const kept = part.is === 'block' && block !== undefined && !isStale(block.id) ? last.get(part.index) : undefined
      const row = kept ?? { key: keyOf(part), draw: drawOf(part), blockId: block?.id, endsAt: timeEndsAt(block) }
      if (part.is === 'block') blockRows.set(part.index, row)
      const item = part.is === 'block' ? items[part.index] : undefined
      if (item && item.block.id === p.selected) rows.push(rowMark(item, p.listRoom))
      rows.push(row)
    }
    last = blockRows

    return rows
  }

  const pickAgain = function* (unseen: UnseenSpace): PageWork<PageRow[]> {
    const { newlySized } = p.heights
    drawn.forEach((b, i) => {
      if (!newlySized.has(b.id)) return
      heights[i] = fitHeight(b, p.motion.get(b.id), p)
      aimAt(b, heights[i])
    })
    items = itemsBy(id => !newlySized.has(id))
    const rows = yield* pick(unseen, id => newlySized.has(id))
    p.heights.settle()

    return rows
  }

  return { rows: yield* pick(p.unseen, () => false), pickAgain }
}
