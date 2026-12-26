import { EDGE, TEXT_X, statusNesting } from '../src/paint-theme'
import type { Paint } from '../src/paint-theme'
import type { Heights } from '../src/heights'
import type { HeldFades } from '../src/held-fades'
import type { BoxAims } from '../src/box-aims'
import { InsetWraps } from '../src/inset-wraps'
import { ReflowHold } from '../src/reflow-hold'
import { UnseenSpace } from '../src/unseen-space'
import { fieldOf } from './gpui-stand-in'

const fieldState = fieldOf('Pinch ships in the beta')

/** What the frame stand-in paints with: one grey for every color, no presses, and the state it keeps between draws. */
export function paintOf(
  motion: Paint['motion'],
  heights: Heights,
  isAtOnce: (key: string) => boolean,
  now: number,
  closedSeen: Map<string, number>,
  rowTextRoom: number | undefined,
  fades: HeldFades,
  boxes: BoxAims,
  insets = new InsetWraps(),
  isGoalMet = false,
  unseen = new UnseenSpace(),
): Paint {
  const noop = () => {}

  const nesting = statusNesting(rowTextRoom === undefined ? Infinity : rowTextRoom + TEXT_X + EDGE, isGoalMet)

  return {
    t: new Proxy({}, { get: () => '#808080' }),
    press: noop,
    select: noop,
    collapse: noop,
    pick: noop,
    takeKeys: noop,
    redraw: noop,
    next: null,
    motion,
    heights,
    isAtOnce,
    sizeReport: (key: string, isWidthDrawn?: boolean) => {
      heights.drawn(key)
      return (size: { width: number; height: number }) => void heights.measure(key, size, 1, isWidthDrawn)
    },
    now,
    drawnAt: () => now,
    newRows: new Map(),
    closedSeen,
    tab: 'needsYou',
    timeLeft: new Map(),
    input: () => fieldState,
    mono: 'Menlo',
    isNarrow: false,
    listRoom: null,
    fades,
    boxes,
    insets,
    reflow: new ReflowHold(),
    unseen,
    wasLeftOut: () => false,
    idScope: '',
    edge: EDGE,
    step: nesting.step,
    statusInset: nesting.inset,
    ...(rowTextRoom === undefined ? {} : { rowTextRoom }),
  } as unknown as Paint
}
