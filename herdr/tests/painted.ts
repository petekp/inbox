import type { HEIGHT_SPRING } from '../../core/view/springs'
import type { StandInContext, StandInField } from './gpui-stand-in'
import type { StandInScroll } from './scroll-stand-in'
import type { Box } from './stand-in-box'
import type { Side } from './stand-in-sides'

export type SpringConfig = typeof HEIGHT_SPRING
export type Handler = (event: unknown, cx: StandInContext) => void

export type Painted = {
  id: string | null
  label: string | null
  isDisabled: boolean
  hasHover: boolean
  /** What the pointer coming over the node or leaving it runs. */
  hovered: ((isOver: boolean, cx: StandInContext) => void) | null
  click: Handler | null
  mouseDown: Handler | null
  keyDown: Handler | null
  keyContext: string | null
  actions: Map<string, Handler>
  /** What a pointer moving or a wheel scrolling over the node runs. */
  pointer: Handler | null
  wheel: Handler | null
  windowPointer: Handler | null
  windowPress: Handler | null
  field: StandInField | null
  parent: Painted | null
  kids: Painted[]
  flow: 'row' | 'column'
  text: string | null
  style: Partial<
    Record<
      Side | 'h' | 'maxH' | 'maxW' | 'minH' | 'minW' | 'shrink' | 'w' | 'gap' | 'line' | 'top' | 'bottom' | 'left',
      number
    >
  > & {
    isGrowing?: boolean
    opacity?: number
    isTruncated?: boolean
    isBaseline?: boolean
    isSemibold?: boolean
    isAbsolute?: boolean
    isClipped?: boolean
    isFilled?: boolean
    isCentered?: boolean
    isWrapping?: boolean
  }
  box: Box
  springs: Map<string, SpringConfig>
  transitions: Map<string, number>
  delays: Map<string, number>
  easeIns: Set<string>
  onSize: ((size: { width: number; height: number }, cx: unknown) => void) | null
  scroll: StandInScroll | null
}
