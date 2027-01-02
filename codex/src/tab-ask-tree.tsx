import type { ComponentChildren } from 'preact'
import { withWholeFlags } from '../../core/domain/text'
import { answersFitLine } from '../../core/view/action-plan'
import type { AnswerRow } from '../../core/view/action-plan'
import { openNoteLine, partPt } from '../../core/view/row-parts'
import type { Connector, RowPart } from '../../core/view/row-parts'
import { pointBlocks, pointTopPt } from '../../core/view/point-lines'
import type { RowView } from '../../core/view/rows'
import { Branch, BranchLines } from './tab-branches'
import { partAttrs } from './tab-part-gap'
import type { Key, Row } from './tab-state'

/** A line of text over the answers, the part `part`. */
type Entry = {
  part: 'command' | 'holdsUp' | 'context' | 'detail'
  draw: (above: RowPart) => ComponentChildren
}

type AnswersProps = {
  rowId: string
  options: Key[]
  answerRow: AnswerRow | null
  above: RowPart
  /** The row's connector ends at the last answer, since no buttons follow. */
  isEnd: boolean
}

/** The attribute on a tree whose answers may sit side by side, naming its row. */
const ANSWERS_ATTRIBUTE = 'data-answers'

/** Whether each row's answers last fit one line, by row id. A row not yet measured draws them side by side. */
let wrappedAnswers = new Set<string>()

const widthsOf = (el: HTMLElement, selector: string): number[] =>
  Array.from(el.querySelectorAll<HTMLElement>(selector), b => b.getBoundingClientRect().width)

/** The space between two buttons on a line under `el`. */
const controlGap = (el: HTMLElement): number => parseFloat(getComputedStyle(el).getPropertyValue('--control-gap')) || 0

/** Whether the answers' buttons, as drawn in `tree`, fit side by side on one line of it. */
function fitsOneLine(tree: HTMLElement): boolean {
  const line = tree.querySelector<HTMLElement>('.branch')

  return line !== null && answersFitLine(widthsOf(tree, '.key'), controlGap(tree), line.clientWidth)
}

const answerTrees = (root: HTMLElement) => root.querySelectorAll<HTMLElement>(`[${ANSWERS_ATTRIBUTE}]`)

/**
 * Measures the answers of every tree under `root` that may draw them side by side, in the form they are drawn in now.
 * True when a row's form changed, so the caller draws again before it measures the rows for their glides.
 */
export function settleAnswers(root: HTMLElement): boolean {
  let isChanged = false
  const wrapped = new Set<string>()
  for (const tree of answerTrees(root)) {
    const rowId = tree.getAttribute(ANSWERS_ATTRIBUTE)
    if (rowId === null) continue
    const wraps = !fitsOneLine(tree)
    if (wrappedAnswers.has(rowId) !== wraps) isChanged = true
    if (wraps) wrapped.add(rowId)
  }
  wrappedAnswers = wrapped

  return isChanged
}

/**
 * Calls `redraw` in the next frame when a tree's width changes its answers' form, as a window resize does. A redraw
 * inside the observer's callback would resize the trees it observes, which the browser reports as a ResizeObserver loop
 * error. Returns the call that watches the trees drawn now, which each draw makes.
 */
export function watchAnswerWidths(root: HTMLElement, redraw: () => void, signal: AbortSignal): () => void {
  let frame: number | null = null
  const observer = new ResizeObserver(() => {
    if (frame !== null || signal.aborted) return
    frame = requestAnimationFrame(() => {
      frame = null
      if (!signal.aborted && settleAnswers(root)) redraw()
    })
  })
  signal.addEventListener('abort', () => {
    observer.disconnect()
    if (frame !== null) cancelAnimationFrame(frame)
  })

  return () => {
    observer.disconnect()
    for (const tree of answerTrees(root)) observer.observe(tree)
  }
}

/**
 * A question's answers, the first branches of its connector. When `answerRow` lets them, and their buttons last fit one
 * line of the tree, they share one branch with the recommendation's reason under them. Otherwise each answer is its own
 * branch with its note under it. `settleAnswers` measures them.
 */
function Answers({ rowId, options, answerRow, above, isEnd }: AnswersProps) {
  if (isSideBySide(rowId, answerRow))
    return (
      <Branch actions={options} part={partAttrs(above, 'answers', 'answers')} isStart isEnd={isEnd}>
        {answerRow.recLine ? (
          <span class="supporting branch-note" {...partAttrs('answers', 'reason', 'answers')}>
            {answerRow.recLine}
          </span>
        ) : null}
      </Branch>
    )

  return (
    <>
      {options.map((o, n) => (
        <Branch
          key={n}
          actions={[o]}
          part={partAttrs(n === 0 ? above : options[n - 1]?.note ? 'note' : 'answer', 'answer', 'answers')}
          isStart={n === 0}
          isEnd={isEnd && n === options.length - 1}
        >
          {o.note ? (
            <span class="supporting branch-note" {...partAttrs('answer', 'note', 'answers')}>
              {o.note}
            </span>
          ) : null}
        </Branch>
      ))}
    </>
  )
}

const isSideBySide = (rowId: string, answerRow: AnswerRow | null): answerRow is AnswerRow =>
  answerRow !== null && !wrappedAnswers.has(rowId)

/** The last part the answers draw, in the form they are drawn in now. */
function answersEnd(rowId: string, options: Key[], answerRow: AnswerRow | null): RowPart {
  if (isSideBySide(rowId, answerRow)) return answerRow.recLine ? 'reason' : 'answers'

  return options.at(-1)?.note ? 'note' : 'answer'
}

/**
 * An open question's or task's command, Holds up line, context and what it offers to pick from, in that order, as the
 * body of its panel. The `options`, a question's answers or a task's steps and results, hang from the row's connector,
 * which starts under the text over them.
 */
export function askTree(
  r: RowView,
  options: Key[],
  answerRow: AnswerRow | null,
  connector: Connector,
): Pick<Row, 'body' | 'bodyEnd'> {
  const holdsUp = openNoteLine(r)
  const drawn = options.length > 0 ? connector : null
  const command = r.commandLine ? withWholeFlags(r.commandLine) : null
  const points = pointBlocks(r)
  const pointTop = pointTopPt(points.length)
  const hasText = Boolean(command || holdsUp || r.contextLine || r.pointLines)
  if (drawn === null && !hasText) return {}

  const entries: Entry[] = [
    ...(command
      ? [
          {
            part: 'command' as const,
            draw: (above: RowPart) => (
              <p class="supporting" {...partAttrs(above, 'command')}>
                {command}
              </p>
            ),
          },
        ]
      : []),
    ...(holdsUp
      ? [
          {
            part: 'holdsUp' as const,
            draw: (above: RowPart) => (
              <p class="holds-up supporting" {...partAttrs(above, 'holdsUp')}>
                {holdsUp}
              </p>
            ),
          },
        ]
      : []),
    ...(r.contextLine
      ? [
          {
            part: 'context' as const,
            draw: (above: RowPart) => (
              <p class="context-line pre-line supporting" {...partAttrs(above, 'context')}>
                {r.contextLine}
              </p>
            ),
          },
        ]
      : []),
    ...(r.pointLines
      ? [
          {
            part: 'detail' as const,
            draw: (above: RowPart) => (
              <div class="supporting" {...partAttrs(above, 'detail')}>
                {points.map((point, n) => (
                  <div
                    key={n}
                    class="pre-line"
                    style={{ paddingTop: `${n === 0 ? Math.max(0, pointTop - partPt(above, 'detail')) : pointTop}px` }}
                  >
                    {point}
                  </div>
                ))}
              </div>
            ),
          },
        ]
      : []),
  ]
  const textEnd: RowPart = entries.at(-1)?.part ?? 'title'

  return {
    body: isConnectorEnd => (
      <div class="tree" {...(answerRow ? { [ANSWERS_ATTRIBUTE]: r.id } : {})}>
        {entries.map((e, n) => e.draw(entries[n - 1]?.part ?? 'title'))}
        {drawn === 'answers' ? (
          <Answers rowId={r.id} options={options} answerRow={answerRow} above={textEnd} isEnd={isConnectorEnd} />
        ) : null}
        {drawn === 'results' ? (
          <BranchLines
            keys={options}
            more={[]}
            above={textEnd}
            part="answers"
            connector={drawn}
            isStart
            isEnd={isConnectorEnd}
          />
        ) : null}
      </div>
    ),
    bodyEnd: () =>
      drawn === 'answers' ? answersEnd(r.id, options, answerRow) : drawn === 'results' ? 'answers' : textEnd,
  }
}
