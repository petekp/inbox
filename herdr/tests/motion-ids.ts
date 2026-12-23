import { allOf, type Painted } from './gpui-stand-in'

const motionOf = (n: Painted): string[] => [...n.transitions.keys(), ...n.springs.keys()].sort()

const AT_NO_SIZE = ', at no size'

const drawsNothing = (n: Painted): boolean =>
  (n.style.h === 0 && !motionOf(n).includes('height')) || (n.style.w === 0 && !motionOf(n).includes('width'))

function drawnBy(n: Painted): string {
  let anchor: Painted | null = n.parent
  while (anchor && anchor.id === null) anchor = anchor.parent
  const textOf = (k: Painted): string => (k.text ?? '') + k.kids.map(textOf).join('')
  const what = n.style.isAbsolute ? `a stroke at x ${n.style.left ?? 0}` : `"${textOf(n)}"`

  return `${what} in ${anchor?.id ?? 'the root'}, moving ${motionOf(n).join(' and ')}`
}

export type MotionIds = { drawn: Map<string, string>; clearAt: Map<string, number> }

export function checkMotionIds(root: Painted, last: MotionIds | null, now: number): MotionIds {
  const moving = allOf(root).filter(n => motionOf(n).length > 0)
  const unnamed = moving.find(n => n.id === null)
  if (unnamed) throw new Error(`an element with no id moves ${drawnBy(unnamed)}, so gpui-kit loses its move`)
  const restarts = moving.filter(n => motionOf(n).some(m => m !== 'left'))
  const drawn = new Map(restarts.map(n => [n.id ?? '', drawnBy(n) + (drawsNothing(n) ? AT_NO_SIZE : '')]))
  const isFadeOnly = (n: Painted) =>
    n.style.isAbsolute === true || motionOf(n).every(m => m === 'opacity' || m === 'left')
  const clearAt = new Map(
    restarts
      .filter(n => n.style.opacity === 0 && isFadeOnly(n))
      .map(n => [
        n.id ?? '',
        last?.clearAt.get(n.id ?? '') ?? now + (n.delays.get('opacity') ?? 0) + (n.transitions.get('opacity') ?? 0),
      ]),
  )
  if (last === null) return { drawn, clearAt }
  const placeOf = (what: string) => (what.endsWith(AT_NO_SIZE) ? what.slice(0, -AT_NO_SIZE.length) : what)
  const countOf = (all: Map<string, string>, what: string, except = '') =>
    [...all].filter(([id, w]) => id !== except && placeOf(w) === what).length
  const isOnly = (id: string, what: string) => countOf(drawn, what, id) === 1 && countOf(last.drawn, what) === 1
  const isEmptied = (id: string) => (drawn.get(id) ?? AT_NO_SIZE).endsWith(AT_NO_SIZE)
  const isFadedOut = (id: string) => (last.clearAt.get(id) ?? Infinity) <= now
  const gone = [...last.drawn].filter(
    ([id, what]) => !what.endsWith(AT_NO_SIZE) && !isFadedOut(id) && isEmptied(id) && isOnly(id, what),
  )
  for (const [was, what] of gone) {
    const to = [...drawn].find(([id, w]) => placeOf(w) === what && !last.drawn.has(id))?.[0]
    if (to !== undefined) throw new Error(`${was} became ${to} while it drew ${what}, so gpui-kit restarts its move`)
  }

  return { drawn, clearAt }
}
