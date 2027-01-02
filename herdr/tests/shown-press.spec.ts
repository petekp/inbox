import './gpui-stand-in'
import { expect, setSystemTime, test } from 'bun:test'

import { closeItem } from '../../core/domain/ledger-close'
import { rowVersion } from '../../core/domain/preconditions'
import type { PressFile } from '../../core/remote/herdr-press-file'
import type { LastPress } from '../../core/remote/herdr-read'
import { pressOn } from '../../core/runtime/session-presses'
import { withLasts } from '../../core/view/pressed'
import { FOLD_QUIET_MS, PRESS_GUARD_MS, SETTLED_MS } from '../../core/view/timing'
import type { Session } from '../../types'
import { NEXT_FRAME_MS } from '../src/block-glide'
import type { Block, RowBlock } from '../src/blocks'
import { GIVE_UP_MS } from '../src/out'
import { LEAD, fileOf, goTo, pathOf, reread, showOthers, terminalOf, toAll, writtenPresses } from './agents'
import { NOW } from './fixtures'
import { framesOf } from './frames'
import type { Step } from './frames'
import {
  allOf,
  hostTasks,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  takenFiles,
  typeIn,
  writtenFiles,
} from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { openOn } from './stopped-draws'

let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))
setSystemTime(new Date(clock))

type Panel = Awaited<ReturnType<typeof openPanel>>

const REFUSED = 'This changed before your press. Nothing was sent.'

function found<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} is not drawn`)

  return value
}

const nodeOf = (panel: Panel, id: string): Painted =>
  found(
    allOf(panel.paint()).find(n => n.id === id),
    id,
  )
const buttonOf = (panel: Panel, rowId: string, label: string) => {
  const row = () => nodeOf(panel, `row ${rowId}`)
  showOthers(panel, row, label)

  return found(
    allOf(row()).find(n => n.label === label),
    `${label} on ${rowId}`,
  )
}
const rowOf = (blocks: Block[], id: string): RowBlock =>
  found(
    blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === id),
    `row ${id}`,
  )
const labelsOf = (blocks: Block[], id: string) => rowOf(blocks, id).buttons.map(b => b.label)
const readOf = (panel: Panel) => found(panel.panel.page.readSession, 'the read')

function pressFiles(): PressFile[] {
  return writtenPresses().map(({ file }) => file)
}

const NO_COMPARE = { comparePage: '', compareInBackground: false }

function hostApplied(s: Session, file: PressFile): Session {
  const r = pressOn(s, file.press, file.pressedAt, { settleWindowMs: SETTLED_MS, holds: file.holds }, NO_COMPARE)
  if ('stale' in r) throw new Error(`the host found ${file.id} stale`)

  return { ...s, ledger: r.ledger, lastActions: withLasts(s.lastActions, r.lasts, r.drop) }
}

async function hostPublish(panel: Panel, session: Session, lastPress: LastPress) {
  await panel.publish(session, { lastPress })
  panel.paint()

  return panel.panel.blocks
}

async function answered() {
  later(SETTLED_MS)
  writtenFiles.length = 0
  takenFiles.clear()
  const panel = await openPanel()
  panel.paint()
  const before = panel.panel.blocks
  const session = readOf(panel).session
  panel.click(buttonOf(panel, 'd11', 'Flick'))
  panel.paint()
  const atPress = panel.panel.blocks
  await panel.settle()
  const file = found(pressFiles().at(-1), 'the answer’s press file')

  return { panel, before, atPress, session, file }
}

function drawnAtNextFrame(panel: Panel) {
  later(NEXT_FRAME_MS)
  panel.paint()
}

const steps = (...blocks: Block[][]): Step[] => blocks.map((b, i): Step => (i === 1 ? [500, b, 'input'] : [i * 500, b]))

test('an answer closes its row at the press, and its host’s publish then draws the same blocks and frames', async () => {
  const { panel, before, atPress, session, file } = await answered()
  expect(labelsOf(before, 'd11')).toContain('Flick')
  expect(labelsOf(atPress, 'd11')).not.toContain('Flick')
  expect(rowOf(atPress, 'd11').buttons.some(b => b.isOut)).toBe(false)
  const after = await hostPublish(panel, hostApplied(session, file), { id: file.id, outcome: 'applied' })
  expect(panel.panel.page.queue.outs).toEqual([])
  expect(after).toEqual(atPress)
  expect(framesOf(steps(before, atPress, after))).toEqual(framesOf(steps(before, atPress)))
})

test('an answer its host refuses reopens its row as it was, with why in red, and glides with no jump of its own', async () => {
  const { panel, before, atPress, session, file } = await answered()
  const after = await hostPublish(panel, session, { id: file.id, outcome: 'refused', why: REFUSED })
  expect(panel.panel.page.queue.shown).toEqual([])
  expect(rowOf(atPress, 'd11').settled).not.toBeNull()
  expect(rowOf(after, 'd11')).toMatchObject({
    settled: null,
    mark: rowOf(before, 'd11').mark,
    feedback: { text: REFUSED, tone: 'error' },
  })
  expect(framesOf(steps(before, atPress, after)).jumps).toEqual(framesOf(steps(before, atPress)).jumps)
  expect(framesOf(steps(before, atPress, after)).heights).not.toEqual(framesOf(steps(before, atPress)).heights)
})

test('an answer no host takes by GIVE_UP_MS is taken back, and its row reopens with why in red', async () => {
  const { panel, before } = await answered()
  later(GIVE_UP_MS)
  await panel.publish(readOf(panel).session)
  panel.paint()
  const after = panel.panel.blocks
  expect(panel.panel.page.queue.outs).toEqual([])
  expect(rowOf(after, 'd11')).toMatchObject({
    settled: null,
    mark: rowOf(before, 'd11').mark,
    feedback: { text: "Not sent: Claude didn't pick this up within 15 seconds.", tone: 'error' },
  })
})

test('two answers close together stay closed while their host applies one, then the other', async () => {
  const { panel, atPress, session, file } = await answered()
  panel.click(nodeOf(panel, 'row d13'))
  drawnAtNextFrame(panel)
  later(PRESS_GUARD_MS + 1)
  panel.click(buttonOf(panel, 'd13', 'Dismiss'))
  panel.paint()
  const bothPressed = panel.panel.blocks
  await panel.settle()
  const second = found(pressFiles().at(-1), 'the Dismiss’s press file')
  expect([panel.panel.page.queue.shown.length, labelsOf(atPress, 'd13')]).toEqual([2, []])
  const first = hostApplied(session, file)
  expect(await hostPublish(panel, first, { id: file.id, outcome: 'applied' })).toEqual(bothPressed)
  expect(panel.panel.page.queue.outs.map(o => o.rowId)).toEqual(['d13'])
  const both = hostApplied(first, second)
  expect(await hostPublish(panel, both, { id: second.id, outcome: 'applied' })).toEqual(bothPressed)
  expect(panel.panel.page.queue.outs).toEqual([])
})

test('an Undo pressed before the host applied the answer opens its row at the press, waits behind the answer, and its host applies both in order', async () => {
  const { panel, session, file } = await answered()
  drawnAtNextFrame(panel)
  later(PRESS_GUARD_MS + 1)
  panel.click(buttonOf(panel, 'd11', 'Cancel'))
  panel.paint()
  expect(rowOf(panel.panel.blocks, 'd11').settled).toBeNull()
  expect(labelsOf(panel.panel.blocks, 'd11')).toContain('Flick')
  await panel.settle()
  const undo = found(pressFiles().at(-1), 'the Undo’s press file')
  const answeredSession = hostApplied(session, file)
  expect(undo.when).toEqual([{ kind: 'row-version', row: 'd11', version: rowVersion(answeredSession, 'd11') }])
  await hostPublish(panel, answeredSession, { id: file.id, outcome: 'applied' })
  expect(panel.panel.page.queue.outs.map(o => o.pressId)).toEqual([undo.id])
  const after = await hostPublish(panel, hostApplied(answeredSession, undo), { id: undo.id, outcome: 'applied' })
  expect(panel.panel.page.queue.outs).toEqual([])
  expect(labelsOf(after, 'd11')).toContain('Flick')
})

test('an answer and its Undo that the host takes and applies before the look reads both end applied, with no line on the row', async () => {
  const { panel, session, file } = await answered()
  drawnAtNextFrame(panel)
  later(PRESS_GUARD_MS + 1)
  panel.click(buttonOf(panel, 'd11', 'Cancel'))
  panel.paint()
  await panel.settle()
  const undo = found(pressFiles().at(-1), 'the Undo’s press file')
  for (const f of writtenFiles) takenFiles.add(f.path)
  const both = hostApplied(hostApplied(session, file), undo)
  const after = await hostPublish(panel, both, { id: undo.id, outcome: 'applied' })
  expect(panel.panel.page.queue.outs).toEqual([])
  expect(rowOf(after, 'd11').feedback).toBeNull()
  expect(labelsOf(after, 'd11')).toContain('Flick')
})

async function undone() {
  const answer = await answered()
  const { panel, session, file } = answer
  const answeredSession = hostApplied(session, file)
  await hostPublish(panel, answeredSession, { id: file.id, outcome: 'applied' })
  drawnAtNextFrame(panel)
  later(PRESS_GUARD_MS + 1)
  const settled = panel.panel.blocks
  panel.click(buttonOf(panel, 'd11', 'Cancel'))
  panel.paint()
  const atPress = panel.panel.blocks
  await panel.settle()
  const undo = found(pressFiles().at(-1), 'the Undo’s press file')

  return { panel, answeredSession, settled, atPress, undo }
}

test('an Undo opens its row at the press, and its host’s publish then draws the same blocks', async () => {
  const { panel, answeredSession, settled, atPress, undo } = await undone()
  expect(rowOf(settled, 'd11').settled).not.toBeNull()
  expect(rowOf(atPress, 'd11').settled).toBeNull()
  expect(labelsOf(atPress, 'd11')).toContain('Flick')
  const after = await hostPublish(panel, hostApplied(answeredSession, undo), { id: undo.id, outcome: 'applied' })
  expect(panel.panel.page.queue.outs).toEqual([])
  expect(after).toEqual(atPress)
})

test('u undoes an answer its host applied since the last draw', async () => {
  const { panel, session, file } = await answered()
  later(PRESS_GUARD_MS + 1)
  const root = panel.paint()
  await panel.publish(hostApplied(session, file), { lastPress: { id: file.id, outcome: 'applied' } })
  panel.press('u', root)
  panel.paint()
  await panel.settle()

  expect(rowOf(panel.panel.blocks, 'd11').settled).toBeNull()
  expect(pressFiles().at(-1)?.press).toMatchObject({ action: 'undo', id: 'd11' })
})

test('an Undo its host refuses takes its row back to its settled form, with why in red', async () => {
  const { panel, answeredSession, settled, atPress, undo } = await undone()
  expect(rowOf(atPress, 'd11').settled).toBeNull()
  const after = await hostPublish(panel, answeredSession, { id: undo.id, outcome: 'refused', why: REFUSED })
  expect(panel.panel.page.queue.shown).toEqual([])
  expect(rowOf(after, 'd11')).toMatchObject({
    settled: rowOf(settled, 'd11').settled,
    feedback: { text: REFUSED, tone: 'error' },
  })
})

async function openedWithNoHost() {
  const panel = await openPanel()
  await panel.settle()
  await panel.publish(readOf(panel).session, { isNotTakingPresses: true })
  let timers: { isCanceled: boolean; fn: (cx: unknown) => void }[] = []
  const { timer } = panel.cx
  const { after } = timer
  timer.after = (ms: number, fn: (cx: unknown) => void) => {
    if (ms === 0) return after(ms, fn as never)
    const set = { isCanceled: false, fn }
    if (ms > 0) timers.push(set)
    return { cancel: () => void (set.isCanceled = true), is_done: () => false }
  }
  panel.click(
    found(
      allOf(panel.paint()).find(n => n.label === 'Open previews'),
      'Open previews',
    ),
  )
  await panel.settle()
  const runTimers = () => {
    const due = timers.filter(t => !t.isCanceled)
    timers = []
    for (const t of due) t.fn(panel.cx)
  }
  const openLine = () => allOf(panel.paint()).some(n => n.text?.startsWith('✓ Opened ') === true)
  return { panel, openLine, runTimers }
}

test('an open the look ran while its host takes no presses shows how it went, then fades on its own', async () => {
  const { panel, openLine, runTimers } = await openedWithNoHost()
  expect(openLine()).toBe(true)
  later(SETTLED_MS)
  runTimers()
  expect(panel.panel.page.queue.lines).toEqual({})
  panel.paint()
  later(SETTLED_MS)
  expect(openLine()).toBe(false)
})

const LEAVING = {
  pointer: async (panel: Panel) => panel.run([{ type: 'note-pointer', isOnNote: false }]),
  person: async (panel: Panel) => goTo(panel, LEAD),
  'person, who had turned back before All was drawn,': async (panel: Panel) => {
    const host = panel.panel
    const cx = host.steps.contextOf(panel.cx as never)
    const key = found(host.page.key, "the page's session")
    const back = () => host.movePage(host.nextPages().place, pages => pages.back(cx), cx)
    back()
    panel.drawAsked()
    const all = found(host.steps.page?.memory.pages, 'All')
    expect([all.top.is, host.page.key]).toEqual(['all', key])
    host.movePage(all.place, pages => pages.open(key, cx), cx)
    panel.drawOnce()
    back()
    await panel.settle()
  },
}

for (const [who, leave] of Object.entries(LEAVING))
  test(`a line a pointer on the note kept past its time goes once the ${who} leaves`, async () => {
    const { panel, runTimers } = await openedWithNoHost()
    const { queue } = panel.panel.page
    sessionFiles.set(pathOf(LEAD), fileOf(LEAD, clock))
    setExtraTerminals([terminalOf(LEAD)])
    await reread(panel)
    panel.paint()
    panel.run([{ type: 'note-pointer', isOnNote: true }])
    later(SETTLED_MS)
    runTimers()
    later(SETTLED_MS)
    runTimers()
    expect(Object.keys(queue.lines)).toHaveLength(1)
    await leave(panel)
    later(FOLD_QUIET_MS)
    runTimers()
    expect(queue.lines).toEqual({})
  })

const DRAWS_TO_ANSWER = 12

async function pressOnD13(panel: Panel, what: 'Explain' | 'Reply') {
  panel.click(nodeOf(panel, 'row d13'))
  later(SETTLED_MS)
  panel.click(buttonOf(panel, 'd13', what))
  if (what === 'Reply') {
    later(SETTLED_MS)
    panel.paint()
    typeIn(found(panel.panel.input, 'the reply field').state, 'Ship it')
    panel.click(buttonOf(panel, 'd13', 'Send'))
  }
  panel.paint()
  await panel.settle()
  return found(pressFiles().at(-1), 'the press file')
}

function saveDraft(panel: Panel): void {
  panel.run([
    { type: 'open-field', id: 'd11' },
    { type: 'edit-draft', id: 'd11', text: 'Not yet' },
    { type: 'close-field', id: 'd11', isDiscard: false },
  ])
}

for (const what of ['Explain', 'Reply'] as const)
  for (const hasDraft of [true, false])
    for (const drawsBetween of [1, 2])
      test(`${what} on a page ${hasDraft ? 'with' : 'without'} a draft never looks unpressed when the file that answers it lands ${drawsBetween} draws after another`, async () => {
        later(SETTLED_MS)
        writtenFiles.length = 0
        const panel = await openPanel()
        if (hasDraft) saveDraft(panel)
        panel.paint()
        const file = await pressOnD13(panel, what)
        const { session } = readOf(panel)
        const other = {
          ...session,
          ledger: closeItem(session.ledger, 'd12', { how: 'claude', outcome: 'handled' }, clock),
        }
        const answer = hostApplied(other, file)
        const tasks = hostTasks()
        tasks.roundsPerDraw = 1
        const told: (string | undefined)[] = []
        const draw = () => {
          later(20)
          panel.drawAsked()
          const row = rowOf(panel.panel.blocks, 'd13')
          told.push(row.settled?.label ?? row.feedback?.text)
        }
        const land = async (s: Session, lastPress: LastPress | null) => {
          await panel.publish({ ...s }, { lastPress })
          panel.panel.steps.contextOf(panel.cx as never).notify()
        }
        await land(other, null)
        for (let i = 0; i < drawsBetween; i += 1) draw()
        for (let i = 0; i < DRAWS_TO_ANSWER; i += 1) {
          await land(answer, { id: file.id, outcome: 'applied' })
          draw()
        }

        expect([...new Set(told)]).toEqual(what === 'Explain' ? ['Sending…', 'Explaining…'] : ['Sending: Ship it'])
      })

test('a page with a draft never shows a press as unpressed on the way back from All, when its host answered it meanwhile', async () => {
  later(SETTLED_MS)
  const panel = await openOn('session')
  saveDraft(panel)
  const file = await pressOnD13(panel, 'Explain')
  const { session } = readOf(panel)
  toAll(panel)
  panel.paint()
  const tasks = hostTasks()
  await panel.publish(hostApplied(session, file), { lastPress: { id: file.id, outcome: 'applied' } })
  const { panel: pane } = panel
  const cx = pane.steps.contextOf(panel.cx as never)
  cx.notify()
  tasks.roundsPerDraw = 0
  later(20)
  panel.drawAsked()
  tasks.roundsPerDraw = 1
  pane.movePage(pane.pages.place, pages => pages.open('herdr:local:s1', cx), cx)
  const told: (string | undefined)[] = []
  for (let i = 0; i < DRAWS_TO_ANSWER; i += 1) {
    later(20)
    panel.drawAsked()
    const row = panel.panel.blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === 'd13')
    if (row) told.push(row.feedback?.text)
  }

  expect([...new Set(told)]).toEqual(['Explaining…'])
})
