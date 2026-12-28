import type { ComponentChildren } from 'preact'
import type { Connector, RowPart } from '../../core/view/row-parts'
import { ActionButton } from './row-actions'
import { partAttrs } from './tab-part-gap'
import type { Key } from './tab-state'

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

/** A button with an arm of its own to its middle. The arms of buttons on one line draw over each other, as one. */
const Branched = ({ action }: { action: Key }) => (
  <span class="branched">
    <span class="branch-keys">
      <ActionButton action={action} />
    </span>
  </span>
)

/**
 * A row's buttons on its connector, with an arm to each line they wrap to. The follow-ups, `more`, start a line of their
 * own when they do not all fit beside `keys`.
 */
export function BranchLines({
  keys,
  more,
  above,
  part,
  connector,
  isStart,
  isEnd,
}: BranchPlace & {
  keys: Key[]
  more: Key[]
  above: RowPart
  part: 'answers' | 'buttons'
  connector: Connector
}) {
  return (
    <div class="branches" data-start={isStart} data-end={isEnd} {...partAttrs(above, part, connector)}>
      {keys.map((action, n) => (
        <Branched key={n} action={action} />
      ))}
      {more.length > 0 ? (
        <div key="more" class="follow-ups">
          {more.map((action, n) => (
            <Branched key={n} action={action} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
