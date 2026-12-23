import { beforeEach, expect, mock, test } from 'bun:test'
import { demoEnvelopeText } from './fixtures'
import { sessionFiles, setExtraTerminals } from './gpui-stand-in'

const scope = await import('../src/scope')
const { scopedViewOf } = scope

let isDrawing = false
const builds = { inDraws: 0, outside: 0 }

mock.module('../src/scope', () => ({
  ...scope,
  scopedViewOf: (...args: Parameters<typeof scopedViewOf>) => {
    if (isDrawing) builds.inDraws += 1
    else builds.outside += 1
    return scopedViewOf(...args)
  },
}))

const {
  LEAD,
  SAME_ID,
  WORKER,
  later,
  now,
  openByName,
  openedOn,
  pathOf,
  reread,
  startedAfresh,
  terminalOf,
  toAll,
  toTab,
} = await import('./agents')
const { stopDraw, drawn } = await import('./stopped-draws')

beforeEach(startedAfresh)

const PAGES = ['all', 'overview', 'needsYou', 'findings', 'prs'] as const

async function openedAt(page: (typeof PAGES)[number]) {
  const opened = await openedOn(LEAD)
  const paint = () => {
    isDrawing = true
    try {
      return opened.paint()
    } finally {
      isDrawing = false
    }
  }
  const panel = { ...opened, paint }
  if (page === 'all') toAll(panel)
  else toTab(panel, page)
  panel.paint()
  return panel
}

const buildsIn = async (run: () => unknown) => {
  Object.assign(builds, { inDraws: 0, outside: 0 })
  await run()
  return { ...builds }
}

const publishWorker = (isNotTakingPresses: boolean) => {
  later(5_000)
  const { address: terminal, id: sessionId } = WORKER
  sessionFiles.set(pathOf(WORKER), demoEnvelopeText({ sessionId, terminal, writtenAt: now(), isNotTakingPresses }))
}

for (const page of PAGES)
  test.each([true, false])(
    `a read of a session’s new file builds the rows of ${page} once, outside a draw, with presses off: %p`,
    async isNotTakingPresses => {
      const panel = await openedAt(page)
      const built = await buildsIn(async () => {
        publishWorker(isNotTakingPresses)
        await reread(panel)
        panel.paint()
        panel.paint()
      })

      expect(built).toEqual({ inDraws: 0, outside: 1 })
    },
  )

test('a move to a page or a tab builds its rows before the draw that shows them', async () => {
  const panel = await openedAt('overview')
  const moves = {
    prs: () => toTab(panel, 'prs'),
    all: () => toAll(panel),
    lead: () => openByName(panel, LEAD),
  }
  for (const [name, move] of Object.entries(moves)) {
    const { inDraws } = await buildsIn(() => (move(), panel.paint()))
    expect([name, inDraws]).toEqual([name, 0])
  }
})

test('the draw after a stopped one builds no rows again', async () => {
  const panel = await openedAt('needsYou')
  const { count } = drawn(panel)
  const first = await buildsIn(() => {
    setExtraTerminals([terminalOf(LEAD), terminalOf(WORKER), { ...terminalOf(SAME_ID), state: 'blocked' }])
    stopDraw(panel, 0.5, count)
  })
  const next = await buildsIn(() => panel.paint())

  expect([first.inDraws, next.inDraws]).toEqual([1, 0])
})
