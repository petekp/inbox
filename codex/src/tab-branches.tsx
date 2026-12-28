import type { ComponentChildren } from 'preact'
import { actionLines } from '../../core/view/action-plan'
import type { Connector, RowPart } from '../../core/view/row-parts'
import { ActionButton } from './row-actions'
import { partAttrs } from './tab-part-gap'
import type { Key } from './tab-state'

/** The attribute on a group of buttons whose lines the tab measures, naming its row, its part and its buttons. */
const LINES_ATTRIBUTE = 'data-button-lines'

/** The lines each group's buttons last took, by its `LINES_ATTRIBUTE`. A group not yet measured draws one line. */
let measuredLines = new Map<string, number[][]>()

/** The space between two buttons on a line under `el`. */
export const controlGap = (el: HTMLElement): number =>
  parseFloat(getComputedStyle(el).getPropertyValue('--control-gap')) || 0

export const widthsOf = (el: HTMLElement, selector: string): number[] =>
  Array.from(el.querySelectorAll<HTMLElement>(selector), b => b.getBoundingClientRect().width)

function linesOf(group: HTMLElement): number[][] {
  const widths = widthsOf(group, '.key')
  const followUpsFrom = widths.length - Number(group.dataset.followUps ?? 0)

  return actionLines(widths.slice(0, followUpsFrom), widths.slice(followUpsFrom), {
    width: group.querySelector<HTMLElement>('.branch')?.clientWidth ?? 0,
    gap: controlGap(group),
    separator: 0,
  }).lines
}

/** Measures the lines of every group under `root`. True when a group's lines changed. */
export function settleBranchLines(root: HTMLElement): boolean {
  const next = new Map<string, number[][]>()
  for (const group of branchGroups(root)) next.set(group.getAttribute(LINES_ATTRIBUTE) ?? '', linesOf(group))
  const isChanged = [...next].some(
    ([id, lines]) => JSON.stringify(lines) !== JSON.stringify(measuredLines.get(id) ?? [lines.flat()]),
  )
  measuredLines = next

  return isChanged
}

export const branchGroups = (root: HTMLElement) => root.querySelectorAll<HTMLElement>(`[${LINES_ATTRIBUTE}]`)

/** Where a branch sits on its row's connector, whose trunk starts at its first branch and ends at its last. */
type BranchPlace = { isStart: boolean; isEnd: boolean }

/**
 * One branch of a row's connector: the trunk down its left, and an arm to the middle of its buttons, which share a line.
 * `children` go under the buttons.
 */
export function Branch({
  actions,
  part,
  isStart,
  isEnd,
  children,
}: BranchPlace & { actions: Key[]; part: Record<string, unknown>; children?: ComponentChildren }) {
  const isShared = actions.length > 1

  return (
    <div class="branch" data-shared={isShared} data-start={isStart} data-end={isEnd} {...part}>
      <span class="branch-buttons">
        <span class="branch-keys">
          {actions.map((action, n) => (
            <ActionButton key={n} action={action} />
          ))}
        </span>
      </span>
      {children}
    </div>
  )
}

/**
 * A row's buttons on its connector, one branch to each line they take. The follow-ups, `more`, start a line of their own
 * when they do not all fit beside `keys`. `settleBranchLines` measures the lines.
 */
export function BranchLines({
  rowId,
  keys,
  more,
  above,
  part,
  connector,
  isStart,
  isEnd,
}: BranchPlace & {
  rowId: string
  keys: Key[]
  more: Key[]
  above: RowPart
  part: 'answers' | 'buttons'
  connector: Connector
}) {
  const buttons = [...keys, ...more]
  const id = JSON.stringify([rowId, part, ...buttons.map(b => b.label)])
  const lines = measuredLines.get(id) ?? [buttons.map((_, n) => n)]

  return (
    <div class="branches" {...{ [LINES_ATTRIBUTE]: id }} data-follow-ups={more.length}>
      {lines.map((line, n) => (
        <Branch
          key={n}
          actions={line.flatMap(at => buttons[at] ?? [])}
          part={partAttrs(n === 0 ? above : part, part, connector)}
          isStart={isStart && n === 0}
          isEnd={isEnd && n === lines.length - 1}
        />
      ))}
    </div>
  )
}
