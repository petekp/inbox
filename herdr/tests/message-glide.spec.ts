import { expect, test } from 'bun:test'

import { CUT_OPACITY, SLIDE_PX } from '../../core/view/row-motion'
import type { Paint } from '../src/paint-theme'
import type { Message } from '../src/screen'
import { columnOf } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { Fades } from './text-fades'
import { Springs } from './test-springs'
import { layout } from './layout'

const { MessageLook } = await import('../src/paint-message')
const { Heights } = await import('../src/heights')
const { HeldFades } = await import('../src/held-fades')
const { BoxAims } = await import('../src/box-aims')
const { LINE, LINE_HEIGHT, TEXT } = await import('../src/paint-theme')

const FRAME_MS = 16
const WIDTH = 300
const BOX = 'fit message'
const LEADING_PX = (LINE_HEIGHT - TEXT) / 2

const reading: Message = { title: 'Reading the inbox…', hint: null, isError: false }
const daemon: Message = {
  title: 'No inbox in this terminal',
  hint: 'This Codex runs on the shared daemon, which the inbox cannot reach. Quit it and start it again with codex --no-daemon.',
  isError: false,
}

const waiting: Message = {
  title: 'Waiting for the inbox',
  hint: 'The agent publishes its inbox here after its next reply.',
  isError: false,
}
const CHANGE_DRAW = 512
const FIRST_IN_DRAW = 656

type Frame = {
  at: number
  box: number
  texts: { text: string; opacity: number; shown: number; hiddenPx: number; fromMiddle: number }[]
}

const textsOf = (n: Painted): Painted[] => [
  ...(n.text !== null && n.kids.length === 0 ? [n] : []),
  ...n.kids.flatMap(textsOf),
]

type Reports = { resizedAt?: number; unreportedAt?: number }

function framesOf(steps: [number, Message][], ms = 1500, reports: Reports = {}): Frame[] {
  const heights = new Heights()
  const held = new HeldFades()
  const boxAims = new BoxAims()
  const look = new MessageLook()
  const springs = new Springs()
  const fades = new Fades()
  const frames: Frame[] = []
  for (let at = 0; at < ms; at += FRAME_MS) {
    const message = steps.findLast(([from]) => at >= from)?.[1] ?? reading
    const resized = heights.takeResized()
    const paint = {
      t: new Proxy({}, { get: () => '#808080' }),
      heights,
      sizeReport: (key: string) => (size: { width: number; height: number }) => void heights.measure(key, size, 1),
      now: at,
      fades: held,
      boxes: boxAims,
    } as unknown as Paint
    held.begin()
    boxAims.begin()
    const root = columnOf([look.draw(message, paint, key => resized.has(key)).draw()], LINE)
    held.drew()
    boxAims.drew()
    springs.declare(root)
    fades.declare(root)
    const shown = springs.shown()
    const { boxes, sized, placed } = layout(root, id => shown.get(id))
    const box = boxes.get(BOX)
    if (!box) throw new Error(`no ${BOX} in the frame at ${at} ms`)
    const texts = textsOf(root).map(n => {
      const b = placed.get(n) ?? { top: 0, height: 0 }
      const visible = Math.max(0, Math.min(b.top + b.height, box.top + box.height) - Math.max(b.top, box.top))
      const shown = b.height > 0 ? visible / b.height : 0
      const fromMiddle = b.top - box.top - box.height / 2
      return { text: n.text ?? '', opacity: fades.opacityOf(n), shown, hiddenPx: b.height - visible, fromMiddle }
    })
    frames.push({ at, box: box.height, texts })
    const reported = (height: number) =>
      at === reports.resizedAt ? { width: WIDTH + 40, height: height + LINE_HEIGHT } : { width: WIDTH, height }
    if (at !== reports.unreportedAt) for (const { node, height } of sized) node.onSize?.(reported(height), null)
    springs.step(FRAME_MS)
    fades.step(FRAME_MS)
  }

  return frames
}

const opacityOf = (f: Frame, text: string): number => f.texts.find(x => x.text === text)?.opacity ?? 0

function expectGlide(frames: Frame[], changeAt: number, from: Message, to: Message) {
  const before = frames.filter(f => f.at < changeAt).at(-1)?.box ?? NaN
  const after = frames.at(-1)?.box ?? NaN
  const moving = frames.filter(f => f.at >= changeAt).map(f => f.box)
  const steps = moving.slice(1).map((h, i) => h - (moving[i] ?? h))
  const between = moving.filter(h => Math.abs(h - before) > 0.5 && Math.abs(h - after) > 0.5)

  expect(Math.abs(after - before)).toBeGreaterThan(10)
  expect(between.length).toBeGreaterThanOrEqual(4)
  expect(Math.max(...steps.map(Math.abs))).toBeLessThan(Math.abs(after - before) / 2)
  expect(steps.every(s => (after > before ? s >= -0.01 : s <= 0.01))).toBe(true)
  const cut = frames.flatMap(f =>
    f.texts.filter(x => x.opacity >= CUT_OPACITY && x.hiddenPx > LEADING_PX).map(x => ({ ...x, at: f.at })),
  )
  expect(cut).toEqual([])
  const outAt = frames.find(f => f.at >= changeAt && opacityOf(f, from.title) < CUT_OPACITY)?.at ?? Infinity
  const movesAt = frames.find(f => f.at >= changeAt && Math.abs(f.box - before) > 0.5)?.at ?? -Infinity
  expect(movesAt).toBeGreaterThanOrEqual(outAt)
  const newOpacities = frames.filter(f => f.at >= changeAt).map(f => opacityOf(f, to.hint ?? to.title))
  const rises = newOpacities.slice(1).map((o, i) => o - (newOpacities[i] ?? o))
  expect(newOpacities.at(-1)).toBe(1)
  expect(newOpacities.filter(o => o > 0.05 && o < 0.95).length).toBeGreaterThanOrEqual(3)
  expect(Math.max(...rises)).toBeLessThan(0.5)
  const restsAt = frames.at(-1)?.texts.find(x => x.text === to.title)?.fromMiddle ?? NaN
  const drifts = frames
    .filter(f => f.at >= changeAt)
    .flatMap(f => f.texts.filter(x => x.text === to.title && x.opacity > 0.05))
    .map(x => Math.abs(x.fromMiddle - restsAt))
  expect(Math.max(...drifts)).toBeLessThanOrEqual(SLIDE_PX / 2)
}

test('a message whose new text takes more lines fades its text out, glides its box taller, then fades the new text in', () => {
  expectGlide(
    framesOf([
      [0, reading],
      [500, daemon],
    ]),
    500,
    reading,
    daemon,
  )
})

test('a message whose new text takes fewer lines fades its text out, glides its box shorter, then fades the new text in', () => {
  expectGlide(
    framesOf([
      [0, daemon],
      [500, reading],
    ]),
    500,
    daemon,
    reading,
  )
})

test('a message shown first draws its text at once, at its own height', () => {
  const [first] = framesOf([[0, daemon]], 32)

  expect(first?.texts.map(x => x.opacity)).toEqual([1, 1])
  expect(first?.texts.every(x => x.shown === 1)).toBe(true)
})

test('a message that goes back to its former text while that text fades out fades it back in, and its box holds still', () => {
  const frames = framesOf([
    [0, reading],
    [500, daemon],
    [560, reading],
  ])
  const boxes = frames.filter(f => f.at >= 480).map(f => f.box)

  expect(new Set(boxes).size).toBe(1)
  expect(opacityOf(frames.at(-1) as Frame, reading.title)).toBe(1)
  expect(frames.some(f => opacityOf(f, daemon.title) > 0)).toBe(false)
})

test('a pane resized while the new text fades in keeps the text shown and the box at its height', () => {
  const resizedAt = 1104
  const frames = framesOf(
    [
      [0, reading],
      [500, daemon],
    ],
    1500,
    { resizedAt },
  )
  const after = frames.at(-1)?.box ?? NaN
  const fromResize = frames.filter(f => f.at >= resizedAt)

  expect(opacityOf(fromResize[0] as Frame, daemon.title)).toBeGreaterThanOrEqual(0.95)
  expect(fromResize.every(f => opacityOf(f, daemon.title) >= 0.95)).toBe(true)
  expect(fromResize.every(f => Math.abs(f.box - after) <= 1)).toBe(true)
})

test('a message that changes again before its new text measures glides on from the box it holds', () => {
  const frames = framesOf(
    [
      [0, reading],
      [CHANGE_DRAW, daemon],
      [FIRST_IN_DRAW + FRAME_MS, waiting],
    ],
    2000,
    { unreportedAt: FIRST_IN_DRAW },
  )

  expect(frames.every(f => opacityOf(f, daemon.title) < CUT_OPACITY)).toBe(true)
  expectGlide(frames, CHANGE_DRAW, reading, waiting)
})
