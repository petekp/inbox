import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { PRESS_GUARD_MS } from '../../core/view/timing'
import {
  AT_SHELL,
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  fileOf,
  found,
  keyOf,
  later,
  now,
  openedOn,
  pathOf,
  pressesSent,
  quietFileOf,
  reread,
  startedAfresh,
  terminalOf,
  toAll,
  type Agent,
  type Panel,
} from './agents'
import { allOf, type fieldOf, sessionFiles, setExtraTerminals, typeIn, type Painted } from './gpui-stand-in'
import { ListWindow } from './list-window'

beforeEach(startedAfresh)

const SETTLED_FRAMES = 60
const CANCEL_GONE_FRAMES = 480
const READING_FRAMES = 180
const ANSWER = 'Leave it gone'

const names = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`)
const NINE = names('n', 9)
const TWO = names('w', 2)

function withQuestions(a: Agent, ids: readonly string[]): string {
  const file = JSON.parse(quietFileOf(a))
  const { items } = JSON.parse(fileOf(a, now())).session.ledger
  const question = items.find((i: { id: string }) => i.id === 'd12')
  file.session.ledger.items = ids.map(id => ({ ...question, id, ask: `Is ${id} ready to show?` }))
  return JSON.stringify(file)
}

const write = async (panel: Panel, a: Agent, ids: readonly string[]) => {
  sessionFiles.set(pathOf(a), withQuestions(a, ids))
  await reread(panel)
}

async function onElevenQuestions(height: number, worker = terminalOf(WORKER)) {
  const panel = await openedOn(LEAD)
  setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID), worker])
  for (const a of [LEAD, SAME_ID]) sessionFiles.set(pathOf(a), quietFileOf(a))
  await write(panel, HERE, NINE)
  await write(panel, WORKER, TWO)
  toAll(panel)
  const list = new ListWindow(panel, height)
  await list.frames(SETTLED_FRAMES)
  const openRow = () =>
    panel.panel.blocks
      .find(b => b.kind === 'row' && b.isSelected)
      ?.id.split('/')
      .at(-1) ?? null
  const press = async (key: string) => {
    list.press(key)
    await list.frames(SETTLED_FRAMES)
  }
  const goTo = async (id: string) => {
    for (let i = 0; i < 20 && openRow() !== id; i += 1) await press('j')
    expect(openRow()).toBe(id)
  }

  return { panel, list, openRow, press, goTo }
}

const idOf = (a: Agent, id: string) => `scoped:${keyOf(a)}/${id}`
const buttonOn = (panel: Panel, rowId: string, label = ANSWER): Painted => {
  const button = allOf(found(panel.drawOnce(), `row ${rowId}`)).find(n => n.label === label)
  if (!button) throw new Error(`${rowId} draws no ${label}`)
  return button
}
const answeredRows = () => pressesSent().map(p => p.row)

test('on All, a question put off for later opens the next one and never comes back in the run, and no answer goes to it', async () => {
  const { openRow, press } = await onElevenQuestions(600)
  const putOff: (string | null)[] = []
  const answered: (string | null)[] = []
  for (const [i] of [...NINE, ...TWO].entries()) {
    const isLater = i % 3 === 1
    ;(isLater ? putOff : answered).push(openRow())
    await press(isLater ? 'q' : 'a')
  }
  expect([...putOff, ...answered].toSorted()).toEqual([...NINE, ...TWO].toSorted())
  await press('a')
  expect(answeredRows()).toEqual(answered)
}, 60_000)

test('on All, a question put off for later waits in the run again once the agent rewrites it', async () => {
  const { panel, openRow, press } = await onElevenQuestions(600)
  const [first, second, ...others] = NINE
  if (first === undefined || second === undefined) throw new Error('two questions are missing')
  await press('q')
  await press('q')
  const file = JSON.parse(sessionFiles.get(pathOf(HERE)) ?? '')
  const { items } = file.session.ledger
  file.session.ledger.items = items.map((i: { id: string }) => (i.id === first ? { ...i, ask: 'Is it ready now?' } : i))
  sessionFiles.set(pathOf(HERE), JSON.stringify(file))
  await reread(panel)
  for (const _ of [...others, ...TWO]) await press('a')
  expect(openRow()).toBe(first)
  await press('a')
  expect(answeredRows()).toEqual([...others, ...TWO, first])
}, 60_000)

for (const height of [400, 700])
  test(`in a list ${height} high, each answer opens the next question with its button in view, past the three a goal shows and into the next project`, async () => {
    const { list, openRow, press } = await onElevenQuestions(height)
    const opened: (string | null)[] = []
    for (const _ of [...NINE, ...TWO]) {
      opened.push(openRow())
      expect({ row: openRow(), isShown: list.isKeyShown('a') }).toEqual({ row: openRow(), isShown: true })
      await press('a')
    }
    expect(opened).toEqual([...NINE, ...TWO])
    expect(openRow()).toBeNull()
    expect(answeredRows()).toEqual([...NINE, ...TWO])
  }, 60_000)

test('a click on each answer goes through the same questions, with the next answer where the last one was', async () => {
  const { panel, list, openRow } = await onElevenQuestions(400)
  const heights: number[] = []
  for (const id of NINE) {
    expect(openRow()).toBe(id)
    const button = buttonOn(panel, idOf(HERE, id))
    await list.frames(1)
    heights.push(list.placeOf(n => n.label === ANSWER && isIn(n, `row ${idOf(HERE, id)}`)).top)
    panel.click(button)
    await list.frames(SETTLED_FRAMES)
  }
  const middle = heights.slice(3, 8)
  expect(Math.max(...middle) - Math.min(...middle)).toBeLessThan(1)
  expect(answeredRows()).toEqual(NINE)
}, 60_000)

test('the next answer stays where the last one was once Cancel has gone from the lines above', async () => {
  const { panel, list, openRow } = await onElevenQuestions(400)
  const heights: number[] = []
  for (const id of NINE) {
    expect(openRow()).toBe(id)
    const button = buttonOn(panel, idOf(HERE, id))
    await list.frames(1)
    heights.push(list.placeOf(n => n.label === ANSWER && isIn(n, `row ${idOf(HERE, id)}`)).top)
    panel.click(button)
    await list.frames(CANCEL_GONE_FRAMES)
  }
  const middle = heights.slice(4, 8)
  expect(Math.max(...middle) - Math.min(...middle)).toBeLessThan(1)
}, 60_000)

test('the open question holds still while Cancel leaves the line above, when the page draws in every fifth frame', async () => {
  const { panel, list, openRow } = await onElevenQuestions(400)
  const framesMoved: number[] = []
  for (const id of NINE.slice(0, -1)) {
    expect(openRow()).toBe(id)
    panel.click(buttonOn(panel, idOf(HERE, id)))
    await list.frames(SETTLED_FRAMES)
    const tops = (await list.frames(CANCEL_GONE_FRAMES, 5)).map(frame => frame.top)
    framesMoved.push(tops.filter(top => Math.abs(top - (tops[0] ?? NaN)) > 1).length)
  }
  expect(Math.max(...framesMoved.slice(4))).toBeLessThanOrEqual(1)
}, 60_000)

test.each([400, 640])(
  'the open question in a %i pt pane never goes back down as the lines above it lose Cancel',
  async height => {
    const { panel, list, openRow } = await onElevenQuestions(height)
    const wentDown: { id: string; by: number }[] = []
    for (const id of NINE.slice(0, -1)) {
      expect(openRow()).toBe(id)
      panel.click(buttonOn(panel, idOf(HERE, id)))
      await list.frames(SETTLED_FRAMES)
      const tops = (await list.frames(READING_FRAMES)).map(frame => frame.top)
      const by = Math.round(Math.max(...tops.slice(1).map((top, i) => top - Math.min(...tops.slice(0, i + 1)))))
      wentDown.push({ id, by })
    }
    expect(wentDown.filter(({ by }) => by > 1)).toEqual([])
  },
  60_000,
)

test.each([
  ['in every frame', 1],
  ['in every fifth frame, after its rows', 5],
])(
  'the list slides one way from each question to the next when the page draws %s',
  async (_, pageEvery) => {
    const { panel, list, openRow } = await onElevenQuestions(400)
    const turnsBack: { id: string; by: number }[] = []
    for (const id of NINE) {
      expect(openRow()).toBe(id)
      panel.click(buttonOn(panel, idOf(HERE, id)))
      const ys = (await list.frames(SETTLED_FRAMES, pageEvery)).map(frame => frame.y)
      const [from, to] = [ys[0] ?? NaN, ys.at(-1) ?? NaN]
      const past = to >= from ? Math.max(...ys) - to : to - Math.min(...ys)
      const before = to >= from ? from - Math.min(...ys) : Math.max(...ys) - from
      turnsBack.push({ id, by: Math.round(Math.max(past, before)) })
    }
    expect(turnsBack).toEqual(NINE.map(id => ({ id, by: 0 })))
  },
  60_000,
)

function isIn(n: Painted, id: string): boolean {
  for (let at: Painted | null = n; at !== null; at = at.parent) if (at.id === id) return true
  return false
}

test('a run begun in the middle goes on from the top with the questions the person skipped', async () => {
  const { openRow, press, goTo } = await onElevenQuestions(400)
  await goTo('n3')
  const opened: (string | null)[] = []
  while (openRow() !== null) {
    opened.push(openRow())
    await press('a')
  }
  expect(opened).toEqual(['n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'w1', 'w2', 'n1', 'n2'])
}, 60_000)

test('a run passes over the questions the person folded and reaches the hidden ones', async () => {
  const { openRow, press, goTo } = await onElevenQuestions(400)
  await goTo('n2')
  await press('z')
  await goTo('n3')
  await press('z')
  for (let i = 0; i < 20 && openRow() !== 'n1'; i += 1) await press('k')
  const opened: (string | null)[] = []
  while (openRow() !== null && opened.length < 12) {
    opened.push(openRow())
    await press('a')
  }
  expect(opened).toEqual(['n1', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'w1', 'w2'])
}, 60_000)

test('a run passes over the questions of a session that can not be reached', async () => {
  const { openRow, press } = await onElevenQuestions(400, terminalOf(WORKER, AT_SHELL))
  const opened: (string | null)[] = []
  while (openRow() !== null && opened.length < 12) {
    opened.push(openRow())
    await press('a')
  }
  expect(opened).toEqual(NINE)
}, 60_000)

test('a question the agent closes stays where it is, and no other opens', async () => {
  const { panel, list, openRow, goTo } = await onElevenQuestions(400)
  await goTo('n2')
  const before = (await list.frames(1)).at(-1)
  await write(
    panel,
    HERE,
    NINE.filter(id => id !== 'n2'),
  )
  const after = (await list.frames(SETTLED_FRAMES)).at(-1)
  expect(after).toMatchObject({ id: idOf(HERE, 'n2'), top: before?.top })
  expect(openRow()).toBe('n2')
}, 60_000)

test('a key held, pressed twice or pressed again before the next question has opened sends one answer', async () => {
  const { panel, list, openRow } = await onElevenQuestions(400)
  const keyDown = (is_held: boolean) =>
    allOf(panel.drawOnce())
      .find(n => n.keyDown !== null)
      ?.keyDown?.({ keystroke: 'a', key_char: 'a', is_held } as never, panel.cx)
  keyDown(false)
  await list.frames(2)
  keyDown(false)
  for (let i = 0; i < SETTLED_FRAMES * 3; i += 1) {
    await list.frames(1)
    keyDown(true)
  }
  expect(answeredRows()).toEqual(['n1'])
  expect(openRow()).toBe('n2')
  keyDown(false)
  await list.frames(SETTLED_FRAMES)
  expect(answeredRows()).toEqual(['n1', 'n2'])
}, 60_000)

test('a click that began before its question had opened sends nothing, and the next one answers', async () => {
  const { panel, list, openRow, press } = await onElevenQuestions(400)
  list.press('a')
  for (let i = 0; i < 20 && openRow() !== 'n2'; i += 1) await list.frames(1)
  await list.frames(8)
  expect(Date.now()).toBeLessThan(panel.panel.drawn.lock?.until ?? 0)
  const early = buttonOn(panel, idOf(HERE, 'n2'))
  panel.mouseDown(early)
  await list.frames(SETTLED_FRAMES)
  const event = { click_count: 1, modifiers: {} }
  for (let at: Painted | null = buttonOn(panel, idOf(HERE, 'n2')); at !== null; at = at.parent)
    if (at.click) {
      at.click(event as never, panel.cx)
      break
    }
  await list.frames(SETTLED_FRAMES)
  expect(answeredRows()).toEqual(['n1'])
  panel.click(buttonOn(panel, idOf(HERE, 'n2')))
  await list.frames(SETTLED_FRAMES)
  expect(answeredRows()).toEqual(['n1', 'n2'])
  await press('a')
  expect(answeredRows()).toEqual(['n1', 'n2', 'n3'])
}, 60_000)

test('a fold key works while the answers of the question that opened are still locked', async () => {
  const { panel, list, openRow } = await onElevenQuestions(400)
  list.press('a')
  await list.frames(2)
  expect(Date.now() < (panel.panel.drawn.lock?.until ?? 0)).toBe(true)
  list.press('z')
  later(PRESS_GUARD_MS)
  await list.frames(SETTLED_FRAMES)
  const row = panel.panel.blocks.find(b => b.id === idOf(HERE, 'n2'))
  expect(row).toMatchObject({ isCollapsed: true })
  expect(openRow()).toBe('n2')
}, 60_000)

test('a click on a locked answer leaves the other buttons to the next click', async () => {
  const { panel, list, openRow } = await onElevenQuestions(400)
  sessionFiles.set(pathOf(SAME_ID), withQuestions(SAME_ID, ['late']))
  await reread(panel)
  await list.frames(SETTLED_FRAMES)
  list.press('a')
  for (let i = 0; i < 20 && openRow() !== 'n2'; i += 1) await list.frames(1)
  await list.frames(8)
  expect(Date.now()).toBeLessThan(panel.panel.drawn.lock?.until ?? 0)
  panel.click(buttonOn(panel, idOf(HERE, 'n2')))
  await list.frames(SETTLED_FRAMES)
  const newRows = () => allOf(panel.drawOnce()).find(n => n.id === 'button all-new-rows')
  const button = newRows()
  if (!button) throw new Error('All offers no new rows')
  panel.click(button)
  await list.frames(SETTLED_FRAMES)
  expect(newRows()).toBeUndefined()
}, 60_000)

const OLD = 'Leave it gone'
const NEW = 'Show it on page 1'

async function rewrittenOnItsPage() {
  const panel = await openedOn(LEAD)
  await write(panel, LEAD, ['n1'])
  const list = new ListWindow(panel, 700)
  await list.frames(SETTLED_FRAMES)
  const rewritten = JSON.parse(withQuestions(LEAD, ['n1']))
  const [question] = rewritten.session.ledger.items
  const options = names('Show it on page ', 9)
  rewritten.session.ledger.items = [{ ...question, ask: 'Where does it show?', options, rec: null }]
  sessionFiles.set(pathOf(LEAD), JSON.stringify(rewritten))
  await reread(panel)
  await list.frames(2)
  const drawn = (label: string) => allOf(found(panel.drawOnce(), 'row n1')).find(n => n.label === label)

  return { panel, list, drawn }
}

test('a question the agent rewrites to a longer one takes no answer until its new answers show whole', async () => {
  const { panel, list, drawn } = await rewrittenOnItsPage()
  await list.frames(PRESS_GUARD_MS / 16)
  list.press('a')
  await list.frames(SETTLED_FRAMES)
  expect(pressesSent()).toEqual([])
  const answer = drawn(NEW)
  if (!answer) throw new Error(`n1 draws no ${NEW}`)
  panel.click(answer)
  await panel.settle()
  expect(answeredRows()).toEqual(['n1'])
}, 60_000)

test('a click on an answer that fades out as the agent rewrites its question neither answers nor folds it', async () => {
  const { panel, list, drawn } = await rewrittenOnItsPage()
  const old = drawn(OLD)
  if (!old) throw new Error(`n1 draws no ${OLD}`)
  panel.click(old)
  await list.frames(2)
  expect(pressesSent()).toEqual([])
  const offersNew = expect.arrayContaining([expect.objectContaining({ label: NEW })])
  expect(panel.panel.blocks).toContainEqual(expect.objectContaining({ id: 'n1', buttons: offersNew }))
}, 60_000)

const answeredFive = async (height = 400) => {
  const run = await onElevenQuestions(height)
  for (const id of NINE.slice(0, 5)) {
    expect(run.openRow()).toBe(id)
    await run.press('a')
  }
  expect(run.openRow()).toBe('n6')
  return run
}
const spread = (tops: readonly number[]) => Math.max(...tops) - Math.min(...tops)

test('the open question holds still when the lines above it change long after it opened', async () => {
  const { panel, list } = await answeredFive(340)
  const tops: number[] = []
  for (let i = 0; i < CANCEL_GONE_FRAMES; i += 1) {
    list.point()
    tops.push(...(await list.frames(1)).map(frame => frame.top))
  }
  const { y } = list.scroll
  await list.frames(SETTLED_FRAMES)
  await reread(panel)
  tops.push(...(await list.frames(READING_FRAMES, 5)).map(frame => frame.top))
  expect(list.scroll.y).toBeLessThan(y - 100)
  expect(spread(tops)).toBeLessThan(10)
  expect(allOf(panel.drawOnce()).some(n => n.label === 'Cancel')).toBe(false)
}, 60_000)

test.each([-40, 15])(
  'the list stays where a scroll of %i leaves it right after an answer',
  async by => {
    const { list } = await answeredFive()
    const before = (await list.frames(1)).at(-1)
    list.wheelBy(by)
    const scrolled = await list.frames(SETTLED_FRAMES)
    expect(scrolled[0]?.top).toBeCloseTo((before?.top ?? NaN) - by, 0)
    expect(spread(scrolled.map(frame => frame.y))).toBeLessThan(1)
  },
  60_000,
)

test.each([
  ['also where the list reaches its top', 600, SETTLED_FRAMES, 78],
  ['also right after an answer', 400, 0, 30],
])(
  'the open question never jumps while the pane changes height, %s',
  async (_, height, wait, steps) => {
    const { list } = await answeredFive(height)
    list.press('a')
    await list.frames(30 + wait)
    const tops: number[] = []
    for (const step of [-5, 5])
      for (let i = 0; i < steps; i += 1) {
        list.height += step
        tops.push(...(await list.frames(1)).map(frame => frame.top))
      }
    const jumps = tops.slice(1).map((top, i) => Math.abs(top - (tops[i] ?? NaN)))
    expect(Math.max(...jumps)).toBeLessThan(10)
  },
  60_000,
)

test.each([0, -40])(
  'a typed reply sent after a scroll of %i brings the next question into view, where it stays',
  async by => {
    const { panel, list, openRow, press } = await answeredFive(340)
    await press('t')
    const state = panel.panel.input?.state
    if (!state) throw new Error('no reply is open')
    typeIn(state, 'Ship it')
    await list.frames(SETTLED_FRAMES)
    if (by !== 0) list.wheelBy(by)
    await list.frames(SETTLED_FRAMES)
    ;(state as unknown as ReturnType<typeof fieldOf>).submit()
    await list.frames(SETTLED_FRAMES)
    expect(openRow()).toBe('n7')
    expect(list.isKeyShown('a')).toBe(true)
    expect(spread((await list.frames(CANCEL_GONE_FRAMES)).map(frame => frame.top))).toBeLessThan(10)
  },
  60_000,
)

test('a cursor on a line opens no question, so the hidden ones stay behind theirs', async () => {
  const { panel, press, goTo } = await onElevenQuestions(700)
  for (const id of NINE.slice(0, 3)) {
    await goTo(id)
    await press('z')
  }
  const shownRows = () => panel.panel.blocks.filter(b => b.kind === 'row').map(b => b.id)
  const before = shownRows()
  const isOnLine = () => panel.panel.blocks.some(b => b.kind === 'work' && b.isSelected)
  for (let i = 0; i < 5 && !isOnLine(); i += 1) await press('j')
  expect(isOnLine()).toBe(true)
  expect(shownRows()).toEqual(before)
}, 60_000)

test('"Something else" and "Show less" move the height of their row one way only', async () => {
  const { list, goTo } = await onElevenQuestions(640)
  await goTo('n1')
  const heights = async () => {
    list.press('v')
    return (await list.frames(SETTLED_FRAMES)).map(shown => shown.height)
  }
  const opening = await heights()
  const shutting = await heights()
  expect(opening).toEqual([...opening].sort((a, b) => a - b))
  expect(shutting).toEqual([...shutting].sort((a, b) => b - a))
  expect(shutting.at(-1)).toBe(opening[0])
  expect(shutting[0]).toBe(opening.at(-1))
})
