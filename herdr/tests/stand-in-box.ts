export type Box = {
  isResting: boolean
  pressStyles: unknown[]
  borders: { left: number; right: number; top: number; bottom: number }
  radius: number
  left?: number
  right?: number
  isSpanning: { top: boolean; bottom: boolean }
  isEndAligned: boolean
  isStartAligned: boolean
  isCenterAligned: boolean
  isFull: boolean
  isHidden: boolean
  isShape: boolean
  size?: number
  textSize?: number
}

export const newBox = (): Box => ({
  isResting: false,
  pressStyles: [],
  borders: { left: 0, right: 0, top: 0, bottom: 0 },
  radius: 0,
  isSpanning: { top: false, bottom: false },
  isEndAligned: false,
  isStartAligned: false,
  isCenterAligned: false,
  isFull: false,
  isHidden: false,
  isShape: false,
})

export const fills = (style: unknown): boolean => {
  let isFilling = false
  const probe: unknown = new Proxy({}, { get: (_t, key) => () => ((isFilling ||= key === 'bg'), probe) })
  if (typeof style === 'function') style(probe)

  return isFilling
}

const BORDERS = {
  border: ['left', 'right', 'top', 'bottom'],
  border_l: ['left'],
  border_r: ['right'],
  border_t: ['top'],
  border_b: ['bottom'],
} as const

const borderOf = (key: string, arg: unknown) => {
  const [, name, width] = /^(border(?:_[lrtb])?)(?:_(\d+))?$/.exec(key) ?? []
  const sides = BORDERS[name as keyof typeof BORDERS]

  return sides ? { sides, width: width === undefined ? Number(arg) : Number(width) } : null
}

export function styleBox(box: Box, key: string, arg: unknown): void {
  const border = borderOf(key, arg)
  for (const side of border?.sides ?? []) box.borders[side] = border?.width ?? 0
  if (key === 'bg') box.isResting = true
  if (key === 'hover' || key === 'active') box.pressStyles.push(arg)
  if (key === 'rounded' && typeof arg === 'number') box.radius = arg
  if (key === 'right') box.right = arg as number
  if (key === 'left') box.left = arg as number
  if (key === 'inset_0') {
    box.left = 0
    box.right = 0
  }
  if (key === 'inset_0' || key === 'top') box.isSpanning.top = true
  if (key === 'inset_0' || key === 'bottom' || key === 'bottom_0') box.isSpanning.bottom = true
  if (key === 'justify_end') box.isEndAligned = true
  if (key === 'items_start') box.isStartAligned = true
  if (key === 'items_center') box.isCenterAligned = true
  if (key === 'w_full' || key === 'size_full') box.isFull = true
  if (key === 'size') box.size = Number.parseFloat(String(arg))
  if (key === 'text_size') box.textSize = Number.parseFloat(String(arg))
  if (key === 'shape') box.isShape = true
  if (key === 'invisible') box.isHidden = true
}
