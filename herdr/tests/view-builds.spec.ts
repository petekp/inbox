import { expect, mock, spyOn, test } from 'bun:test'
import { openPanel } from './gpui-stand-in'

const screen = await import('../src/screen')
const { readView } = screen
const { NOW } = await import('./fixtures')
const { FRAME_MS } = await import('./frame-grid')

let isDrawing = false
const builds = { inDraws: 0, outside: 0 }

mock.module('../src/screen', () => ({
  ...screen,
  readView: (...args: Parameters<typeof readView>) => {
    if (isDrawing) builds.inDraws += 1
    else builds.outside += 1
    return readView(...args)
  },
}))

const RUN_MS = 30_000

test('draws while only the clock moves never build the session view, past the times the clock changes it', async () => {
  let clock = NOW
  const now = spyOn(Date, 'now').mockImplementation(() => clock)
  try {
    const { panel, paint, cx } = await openPanel()
    const draw = () => {
      isDrawing = true
      try {
        paint()
      } finally {
        isDrawing = false
      }
    }
    draw()
    builds.inDraws = 0
    for (; clock < NOW + RUN_MS; clock += FRAME_MS) draw()
    builds.outside = 0
    panel.viewCache.prepare(cx as never)

    expect({ inDraws: builds.inDraws, isExpired: builds.outside > 0 }).toEqual({ inDraws: 0, isExpired: true })
  } finally {
    now.mockRestore()
  }
})
