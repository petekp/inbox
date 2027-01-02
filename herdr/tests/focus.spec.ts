import { expect, setSystemTime, test } from 'bun:test'

import { GOAL_KEYS_ID } from '../../core/view/status-keys'
import { isOpenRow } from '../src/blocks'
import { found, openHelp, waitForLock } from './agents'
import { NOW } from './fixtures'
import { allOf, focusTerminal, giveKeysElsewhere, keysHolder, openPanel, typeIn } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

setSystemTime(new Date(NOW))

let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))

const idsOf = (root: Painted, prefix: string) =>
  allOf(root).flatMap(n => (n.id?.startsWith(prefix) && n.click ? [n.id] : []))

const byId = (root: Painted, id: string) => allOf(root).find(n => n.id === id)

function openRowWithReply(panel: Awaited<ReturnType<typeof openPanel>>, hasAnswers = true): string {
  const isKind = (id: string) =>
    panel.panel.drawn.blocks.some(
      b => b.kind === 'row' && `row ${b.id}` === id && b.buttons.some(k => k.role === 'answer') === hasAnswers,
    )
  const offersReply = (id: string) => allOf(byId(panel.paint(), id)!).some(n => n.label === 'Reply')

  return idsOf(panel.paint(), 'row ').find(id => {
    panel.run([{ type: 'show-options', id: id.replace(/^row /, ''), isShown: true }])
    if (!offersReply(id)) panel.click(byId(panel.paint(), id)!)
    return offersReply(id) && isKind(id)
  })!
}

async function reach(path: string[]) {
  const panel = await openPanel()
  for (const id of path) {
    const target = byId(panel.paint(), id)
    if (target === undefined) return null
    panel.click(target)
    await panel.settle()
  }

  return panel
}

async function sweep() {
  const fields: { rowId: string; misses: string[] }[] = []
  const outButtons: Painted[] = []
  const first = await openPanel()
  for (const tab of idsOf(first.paint(), 'tab ')) {
    const onTab = await reach([tab])
    if (onTab === null) continue
    const starts = [[tab], ...idsOf(onTab.paint(), 'row ').map(row => [tab, row])]
    for (const start of starts) {
      const before = await reach(start)
      if (before === null) continue
      for (const button of idsOf(before.paint(), 'button ')) {
        const panel = await reach([...start, button])
        if (panel === null) continue
        const painted = allOf(panel.paint())
        outButtons.push(...painted.filter(n => n.isDisabled))
        const field = painted.find(n => n.field !== null)
        const state = field?.field
        if (field === undefined || !state || field.parent === null || panel.panel.input === null) continue
        const rowId = panel.panel.input.rowId
        const misses: string[] = []
        const clicks: [string, Painted][] = [
          ['its text', field],
          ['its box', field.parent],
          ['the list', painted.find(n => n.id === 'inbox-list')!],
        ]
        for (const [where, target] of clicks) {
          giveKeysElsewhere()
          panel.click(target)
          if (keysHolder() !== state) misses.push(`a click on ${where}`)
        }
        if (!allOf(panel.paint()).some(n => n.field === state)) misses.push('the field drawn again')
        const help = openHelp(panel)
        panel.click(found(help, 'inbox-list'))
        if (keysHolder() !== 'panel') misses.push('the look taking the keys under Help')
        fields.push({ rowId, misses })
      }
    }
  }

  return { fields, outButtons }
}

const swept = await sweep()

test('a click on an open text field, on its box or in the list gives the field the keys, and under Help the look', () => {
  const rowIds = swept.fields.map(f => f.rowId)
  expect(rowIds).toContain(GOAL_KEYS_ID)
  expect(rowIds.some(id => id !== GOAL_KEYS_ID)).toBe(true)
  expect(swept.fields.filter(f => f.misses.length > 0)).toEqual([])
})

test('a button whose press is out takes no hover and no click', () => {
  expect(swept.outButtons.length).toBeGreaterThan(0)
  expect(swept.outButtons.filter(n => n.hasHover || n.click !== null).map(n => n.id)).toEqual([])
})

test('a press on a row with a status line above its buttons keeps the buttons on the same line of the row', async () => {
  const panel = (await reach(['row d18']))!
  const buttonsLine = () => {
    const underTitle = byId(panel.paint(), 'form d18')!
    return underTitle.kids.findIndex(k => allOf(k).some(n => n.label === 'Explain'))
  }
  const before = buttonsLine()
  waitForLock(panel, later)
  const explain = allOf(byId(panel.paint(), 'row d18')!).find(n => n.label === 'Explain')!
  panel.click(explain)
  await panel.settle()
  expect(panel.panel.page.queue.outs.map(o => o.rowId)).toEqual(['d18'])
  expect([before, buttonsLine()]).toEqual([1, 1])
})

test('a typed reply waits with its session while the panel follows another terminal, and comes back with it', async () => {
  const panel = await openPanel()
  const rowId = openRowWithReply(panel)
  const pressReply = () => panel.click(allOf(byId(panel.paint(), rowId)!).find(n => n.label === 'Reply')!)
  pressReply()
  typeIn(panel.panel.input!.state, 'Ran it and it passed')
  focusTerminal('t2')
  panel.paint()
  expect(panel.panel.page.key).toBeNull()
  focusTerminal('t1')
  panel.paint()
  await panel.settle()
  expect(openRowWithReply(panel)).toBe(rowId)
  pressReply()
  expect(panel.panel.input?.state.value()).toBe('Ran it and it passed')
})

test('a reply sent before the panel follows another terminal is still out when it comes back, so its confirmation can drop the draft', async () => {
  const panel = await openPanel()
  const rowId = openRowWithReply(panel)
  panel.click(allOf(byId(panel.paint(), rowId)!).find(n => n.label === 'Reply')!)
  typeIn(panel.panel.input!.state, 'Ran it and it passed')
  waitForLock(panel, later)
  panel.click(allOf(byId(panel.paint(), rowId)!).find(n => n.label === 'Send')!)
  await panel.settle()
  expect(Object.values(panel.panel.page.ui.sentReplies).map(t => t.text)).toEqual(['Ran it and it passed'])
  focusTerminal('t2')
  panel.paint()
  focusTerminal('t1')
  panel.paint()
  await panel.settle()
  expect(panel.panel.page.queue.outs.map(o => `row ${o.rowId}`)).toEqual([rowId])
  expect(Object.values(panel.panel.page.ui.sentReplies).map(t => t.text)).toEqual(['Ran it and it passed'])
})

test('a click on an open row’s title collapses it and closes its reply field, and the draft is there once it expands', async () => {
  const panel = await openPanel()
  const rowId = openRowWithReply(panel)
  const pressReply = () => panel.click(allOf(byId(panel.paint(), rowId)!).find(n => n.label === 'Reply')!)
  pressReply()
  typeIn(panel.panel.input!.state, 'Ran it and it passed')
  waitForLock(panel, later)
  panel.click(byId(panel.paint(), rowId.replace(/^row /, 'title text '))!)
  expect(panel.panel.page.ui.typing).toBeNull()
  expect(allOf(byId(panel.paint(), rowId)!).some(n => n.label === 'Reply')).toBe(false)
  panel.click(byId(panel.paint(), rowId)!)
  pressReply()
  expect(panel.panel.input?.state.value()).toBe('Ran it and it passed')
})

test('a row folded with its reply field open keeps the field and its words above its buttons while it fades', async () => {
  const panel = await openPanel()
  const rowId = openRowWithReply(panel)
  const row = () => allOf(byId(panel.paint(), rowId)!)
  panel.click(row().find(n => n.label === 'Reply')!)
  const { state } = panel.panel.input!
  typeIn(state, 'Ran it and it passed')
  await panel.settle()
  waitForLock(panel, later)
  panel.click(byId(panel.paint(), rowId.replace(/^row /, 'title text '))!)
  const closing = row()
  expect(closing.some(n => n.label === 'Send')).toBe(true)
  expect(closing.filter(n => n.field !== null).map(n => n.field?.value())).toEqual(['Ran it and it passed'])
  expect(panel.panel.input).toBeNull()
  giveKeysElsewhere()
  panel.click(closing.find(n => n.field !== null)!)
  expect(keysHolder()).not.toBe(state as unknown)
  setSystemTime(new Date((clock += 2_000)))
  panel.paint()
  await panel.settle()
  expect(row().some(n => n.field !== null)).toBe(false)
})

test('a click anywhere on an open row folds it, except on or just beside its buttons, answers and field, and a second click of a double-click turns the row but presses no button', async () => {
  const panel = await openPanel()
  const rowId = openRowWithReply(panel, false)
  const isOpen = () => {
    panel.paint()
    return panel.panel.drawn.blocks.some(b => b.kind === 'row' && `row ${b.id}` === rowId && isOpenRow(b))
  }
  const row = () => byId(panel.paint(), rowId)!
  const nodeOf = (isIt: (n: Painted) => boolean) => allOf(row()).find(isIt)!
  const button = (label: string) => () => nodeOf(n => n.label === label)
  const guardOf = (target: () => Painted) => () => target().parent!
  const lineOfButtons = () => button('Explain')().parent!.parent!
  const field = () => nodeOf(n => n.field !== null)
  const title = () => nodeOf(n => n.id === rowId.replace(/^row /, 'title text '))
  const open = () => {
    waitForLock(panel, later)
    if (!isOpen()) panel.click(row())
    waitForLock(panel, later)
  }

  for (const whole of [row, title, lineOfButtons]) {
    open()
    panel.click(whole())
    expect(isOpen()).toBe(false)
  }
  panel.click(row(), {}, 2)
  expect(isOpen()).toBe(true)
  panel.click(title(), {}, 3)
  expect(isOpen()).toBe(false)
  open()

  const kept = (target: () => Painted) => {
    const node = target()
    const reached = panel.mouseDown(node)
    expect(allOf(reached).some(n => n.id === rowId)).toBe(false)
    panel.click(target())
    expect(isOpen()).toBe(true)
  }
  panel.click(button('Reply')(), {}, 2)
  expect(panel.panel.input).toBeNull()
  kept(guardOf(button('Reply')))
  const edgeStrip = (n: number) => () => {
    const strips = lineOfButtons().kids.filter(k => k.kids.length === 0 && k.id === null && k.label === null)
    const strip = strips[n]
    if (strips.length !== 2 || strip === undefined) throw new Error('no guard above and below the buttons')
    return strip
  }
  kept(edgeStrip(0))
  kept(edgeStrip(1))
  panel.click(title())
  expect(allOf(panel.mouseDown(button('Reply')())).some(n => n.id === rowId)).toBe(true)
  open()
  panel.click(button('Reply')())
  kept(field)
  kept(guardOf(field))
  kept(guardOf(button('Send')))
  expect(panel.panel.input).not.toBeNull()

  const answerOf = () => {
    for (const block of panel.panel.drawn.blocks) {
      if (block.kind !== 'row') continue
      const option = block.buttons.find(b => b.role === 'answer')
      if (option !== undefined) return { id: `row ${block.id}`, buttonId: option.id }
    }
    throw new Error('no row with answers')
  }
  waitForLock(panel, later)
  openRowWithReply(panel)
  const answer = answerOf()
  waitForLock(panel, later)
  if (!allOf(byId(panel.paint(), answer.id)!).some(n => n.id === `button ${answer.buttonId}`))
    panel.click(byId(panel.paint(), answer.id)!)
  waitForLock(panel, later)
  const option = () => allOf(byId(panel.paint(), answer.id)!).find(n => n.id === `button ${answer.buttonId}`)!
  const reachedFrom = (node: Painted) => allOf(panel.mouseDown(node)).some(n => n.id === answer.id)
  expect(reachedFrom(option().parent!)).toBe(false)
  expect(reachedFrom(option().parent!.parent!)).toBe(true)

  const drawnIds = () => {
    panel.paint()
    return panel.panel.drawn.blocks.map(b => b.id)
  }
  const turnsOnlyInARunOfItsOwn = (idStart: string) => {
    const fold = () => {
      const node = allOf(panel.paint()).find(n => n.id?.startsWith(idStart) && n.click)
      if (node === undefined) throw new Error(`no ${idStart}`)
      return node
    }
    const before = drawnIds()
    panel.click(fold(), {}, 2)
    expect(drawnIds()).toEqual(before)
    panel.click(fold())
    expect(drawnIds()).not.toEqual(before)
    panel.click(fold(), {}, 2)
    expect(drawnIds()).toEqual(before)
  }
  const statusTab = byId(panel.paint(), 'tab overview')
  if (statusTab === undefined) throw new Error('no Status tab')
  panel.click(statusTab)
  turnsOnlyInARunOfItsOwn('fold press ')
})
