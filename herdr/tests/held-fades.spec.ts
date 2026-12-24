import { expect, test } from 'bun:test'

const { HeldFades } = await import('../src/held-fades')

const DRAW_MS = 16

const followed = (joinedTo: number, joinedMs: number) => {
  const fades = new HeldFades()
  fades.fade('joined', 1, 0, 0, 0)
  fades.still('column', 1, 0)
  fades.drew()
  const shown: { column: number; joined: number }[] = []
  for (let now = DRAW_MS; now <= 10 * DRAW_MS; now += DRAW_MS) {
    fades.begin()
    fades.fade('joined', joinedTo, joinedMs, now, now)
    fades.goes('column', now, () => fades.join('column', 'joined', now))
    fades.drew()
    const at = now + DRAW_MS / 2
    shown.push({ column: fades.elementShownOf('column', at) ?? -1, joined: fades.shownOf('joined', at) ?? -1 })
  }

  return shown
}

test('a column at rest that goes follows the stroke it joins while that stroke holds', () => {
  const shown = followed(1, 0)

  expect(shown.map(s => s.column)).toEqual(shown.map(() => 1))
})

test('a column at rest that goes follows the stroke it joins down to where that stroke stops', () => {
  const shown = followed(0.5, 120)

  for (const s of shown) expect(s.column).toBeCloseTo(s.joined, 5)
  expect(shown.at(-1)?.column).toBeCloseTo(0.5, 5)
})
