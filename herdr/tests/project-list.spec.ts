import { beforeEach, expect, test } from 'bun:test'

import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import type { Session } from '../../types'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  activePage,
  buttonOf,
  changedWhileHidden,
  found,
  goTo,
  keyOf,
  later,
  now,
  openedOn,
  paintUpdate,
  pathOf,
  placeOf,
  pressesSent,
  reread,
  scopedRow,
  sentOnlyTo,
  startedAfresh,
  terminalOf,
  toAll,
  toTab,
} from './agents'
import { AGENT, NOW } from './fixtures'
import { allOf, copyPlace, sessionFiles, setExtraTerminals, typeIn, type Painted } from './gpui-stand-in'

beforeEach(startedAfresh)

const MINUTE = 60_000
const demo = demoSession(NOW, AGENT)

type Waiting = {
  asks?: readonly string[]
  finds?: readonly string[]
  at?: number
  permission?: string
  question?: string
  hasStatus?: true
}

function save(a: Agent, { asks = [], finds = [], at = now() - MINUTE, permission, question, hasStatus }: Waiting = {}) {
  const base = emptySession()
  const items = demo.ledger.items.filter(i => asks.includes(i.id)).map(i => ({ ...i, at }))
  const findings = demo.ledger.findings.filter(f => finds.includes(f.id)).map(f => ({ ...f, at }))
  const session: Session = {
    ...base,
    place: placeOf(a),
    ledger: {
      ...base.ledger,
      items,
      findings,
      ...(hasStatus && demo.ledger.overview && { overview: { ...demo.ledger.overview, children: [] } }),
    },
  }
  const envelope = {
    host: 'claude-code' as const,
    agent: AGENT,
    sessionId: a.id,
    writtenAt: now(),
    remoteActions: REMOTE_ACTIONS,
    terminal: a.address.replace(/^.*\//, ''),
    ...(permission && { openDialog: 'permission' as const, openDialogText: permission }),
    ...(question && { openDialog: 'question' as const, openDialogText: question }),
  }
  sessionFiles.set(pathOf(a), JSON.stringify(herdrEnvelope(envelope, session)))
}

async function onEmptyPage(waiting: [Agent, Waiting][], tab: 'needsYou' | 'findings' = 'needsYou'): Promise<Panel> {
  const panel = await openedOn(HERE)
  for (const a of [HERE, LEAD, SAME_ID, WORKER]) save(a)
  for (const [a, rows] of waiting) save(a, rows)
  await reread(panel)
  toTab(panel, tab)
  settled(panel)
  return panel
}

function settled(panel: Panel) {
  panel.paint()
  later(1_000)
  panel.paint()
}

const shown = (panel: Panel) => {
  panel.paint()
  return panel.panel.blocks.map(b => {
    if (b.kind === 'empty') return [b.empty.title, b.empty.hint]
    if (b.kind === 'listed') return `listed ${b.name}`
    return b.kind === 'row' ? `row ${b.id}` : b.kind
  })
}
const rowOn = (panel: Panel, id: string) => {
  const block = panel.panel.blocks.find(b => `row ${b.id}` === id)
  if (block?.kind !== 'row') throw new Error(`${id} is not drawn`)
  return block
}
const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')
const titleOf = (panel: Panel) => textOf(found(panel.paint(), 'page-title'))

const labelled = (panel: Panel, label: string) => {
  const node = allOf(panel.paint()).find(n => n.label === label)
  if (!node) throw new Error(`${label} is not drawn`)
  return node
}
const listedOn = (panel: Panel, name: string) => {
  const block = panel.panel.blocks.find(b => b.kind === 'listed' && b.name === name)
  if (block?.kind !== 'listed') throw new Error(`${name} is not listed`)
  return block
}
const pressProject = (panel: Panel, name: string) =>
  panel.click(found(panel.paint(), `press ${listedOn(panel, name).id}`))

const HERE_EMPTY = ['Nothing needed in t1', null]
const NAMES = ['box-2-t1', 't1', 't7', 't8']
const listedBut = (...waiting: string[]) => NAMES.filter(n => !waiting.includes(n)).map(n => `listed ${n}`)
const openRow = (panel: Panel, row: string) => {
  panel.click(found(panel.paint(), row))
  settled(panel)
}

test('an empty Asks tab lists the projects, the one that waits first, and its question opens in place and is answered there', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11', 'd12'] }]])
  const [first, second] = [scopedRow(WORKER, 'd11'), scopedRow(WORKER, 'd12')]
  const ownName = titleOf(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, first, ...listedBut('t7')])
  expect(rowOn(panel, first).isSelected).toBe(false)

  panel.click(buttonOf(panel, first, 'Flick'))
  expect(titleOf(panel)).toBe(ownName)
  expect(shown(panel)).toEqual([HERE_EMPTY, first, ...listedBut('t7')])
  expect(rowOn(panel, first).settled?.label).toBe('↳ Sending: Flick')
  await panel.settle()
  sentOnlyTo(WORKER, 'd11')

  save(WORKER, { asks: ['d12'] })
  await reread(panel)
  settled(panel)
  later(10_000)
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, second, ...listedBut('t7')])
  expect(rowOn(panel, second).isSelected).toBe(false)
})

test('the page glides when its own last row leaves and the projects take its place', async () => {
  const panel = await openedOn(HERE)
  for (const a of [LEAD, SAME_ID]) save(a)
  save(WORKER, { asks: ['d11'] })
  save(HERE, { asks: ['d12'] })
  await reread(panel)
  toTab(panel, 'needsYou')
  settled(panel)
  const next = scopedRow(WORKER, 'd11')
  const own = found(panel.paint(), 'row d12').id

  save(HERE)
  await reread(panel)
  const ids = allOf(panel.paint()).map(n => n.id)
  expect(ids).toContain(own)
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, next, ...listedBut('t7')])
})

test('a quick second key press does not answer the row that opens after another session’s', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  buttonOf(panel, scopedRow(WORKER, 'd11'), 'Flick')
  save(HERE, { asks: ['d12'] })
  await reread(panel)
  settled(panel)

  panel.press('a')
  later(50)
  paintUpdate(panel)
  expect(rowOn(panel, 'row d12').isSelected).toBe(true)
  panel.press('a')
  await panel.settle()
  sentOnlyTo(WORKER, 'd11')
  later(PRESS_GUARD_MS)
  panel.paint()
  panel.press('a')
  await panel.settle()
  expect(pressesSent().map(p => p.row)).toEqual(['d11', 'd12'])
})

test('a reply on a project’s question stays open while the page’s own file can’t be read', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  buttonOf(panel, row, 'Flick')
  panel.press('t')
  panel.paint()
  const { input } = panel.panel
  if (!input) throw new Error('no reply is open')
  typeIn(input.state, 'Ship it')

  sessionFiles.set(pathOf(HERE), '{broken')
  await reread(panel)
  settled(panel)
  expect(shown(panel)).toContain(row)
  expect(panel.panel.input?.state).toBe(input.state)
  panel.click(buttonOf(panel, row, 'Send'))
  await panel.settle()
  sentOnlyTo(WORKER, 'd11')
})

test('an open row that says what it holds up keeps its text in place as its answer is pressed', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'], hasStatus: true }]])
  const row = scopedRow(WORKER, 'd11')
  const context = 'A glance stays up until it times out'
  const spaceAbove = () => {
    let node = allOf(found(activePage(paintUpdate(panel)), row)).find(n => n.text?.startsWith(context)) ?? null
    if (node === null) throw new Error('the context line is not drawn')
    let space = 0
    for (; node !== null && node.id !== row; node = node.parent) space += node.style.pt ?? 0
    return space
  }
  buttonOf(panel, row, 'Flick')
  settled(panel)
  expect(textOf(found(panel.paint(), row))).toContain('Holds up')
  const before = spaceAbove()

  panel.click(buttonOf(panel, row, 'Flick'))
  const after = spaceAbove()
  expect(rowOn(panel, row).settled?.label).toBe('↳ Sending: Flick')
  expect(after).toBe(before)
})

test('a session at a permission prompt shows as a row that says, once it is open, where to answer and offers to go there', async () => {
  const panel = await onEmptyPage([[WORKER, { permission: 'npm test' }]])
  const row = panel.panel.blocks.find(b => b.kind === 'row')
  if (!row) throw new Error('no row is drawn')
  const saysWhere = () => textOf(panel.paint()).split(`Answer in ${AGENT}'s dialog.`).length - 1
  expect(textOf(panel.paint())).toContain('Allow npm test?')
  expect(shown(panel).slice(0, 2)).toEqual([HERE_EMPTY, `row ${row.id}`])
  expect(saysWhere()).toBe(0)

  panel.click(found(panel.paint(), `row ${row.id}`))
  expect(saysWhere()).toBe(1)
  expect(rowOn(panel, `row ${row.id}`).isSelected).toBe(true)
  settled(panel)
  expect(textOf(panel.paint())).toContain('Go there')
  expect(saysWhere()).toBe(1)

  panel.click(found(panel.paint(), `row ${row.id}`))
  settled(panel)
  expect(saysWhere()).toBe(0)
})

test('a session whose own question dialog is open shows as a row that says, once it is open, that it waits in its terminal', async () => {
  const panel = await onEmptyPage([[WORKER, { question: 'Which port?' }]])
  const row = panel.panel.blocks.find(b => b.kind === 'row')
  if (!row) throw new Error('no row is drawn')
  expect(textOf(panel.paint())).toContain('Which port?')
  openRow(panel, `row ${row.id}`)
  expect(textOf(panel.paint())).toContain('Waits in its terminal')
})

test('an answered row and its Cancel are still there after a look at the other tab', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11', 'd12'] }]])
  const first = scopedRow(WORKER, 'd11')
  panel.click(buttonOf(panel, first, 'Flick'))
  await panel.settle()
  const sent = pressesSent().length

  toTab(panel, 'findings')
  settled(panel)
  toTab(panel, 'needsYou')
  settled(panel)
  expect(rowOn(panel, first).settled?.label).toBe('↳ Sending: Flick')
  panel.press('u')
  await panel.settle()
  expect(pressesSent().length).toBe(sent + 1)
})

test('an answered row and its Cancel are still there after a look at another terminal', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11', 'd12'] }]])
  const first = scopedRow(WORKER, 'd11')
  panel.click(buttonOf(panel, first, 'Flick'))
  await panel.settle()

  await goTo(panel, LEAD)
  await goTo(panel, HERE)
  settled(panel)
  expect(rowOn(panel, first).settled?.label).toBe('↳ Sending: Flick')
})

test('a row left open closes as the person goes to another terminal, so the page’s own question takes the keys', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const next = scopedRow(WORKER, 'd11')
  buttonOf(panel, next, 'Flick')
  await goTo(panel, LEAD)
  save(HERE, { asks: ['d12'] })
  await reread(panel)
  await goTo(panel, HERE)
  settled(panel)

  expect(shown(panel)).not.toContain(next)
  expect(rowOn(panel, 'row d12').isSelected).toBe(true)
})

test('an ask of the page’s own session leads the tab, and the open next row stays under it until the person leaves it', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const next = scopedRow(WORKER, 'd11')
  buttonOf(panel, next, 'Flick')
  save(HERE, { asks: ['d12'] })
  await reread(panel)
  settled(panel)
  expect(shown(panel).indexOf('row d12')).toBeGreaterThan(-1)
  expect(shown(panel).indexOf(next)).toBeGreaterThan(shown(panel).indexOf('row d12'))
  expect(rowOn(panel, next).isSelected).toBe(true)

  panel.click(found(panel.paint(), 'row d12'))
  settled(panel)
  expect(shown(panel)).not.toContain(next)
  expect(allOf(panel.paint()).some(n => n.id === 'row d12')).toBe(true)
})

test('Not now shows on a row once its reply field closes, and its Undo brings the row back open', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  buttonOf(panel, row, 'Flick')
  panel.press('t')
  panel.paint()
  const { input } = panel.panel
  if (!input) throw new Error('no reply is open')
  typeIn(input.state, 'Ship it')
  settled(panel)
  expect(textOf(panel.paint())).not.toContain('Not now')
  panel.press('escape')
  settled(panel)

  panel.click(labelled(panel, 'Not now'))
  settled(panel)
  expect(rowOn(panel, row).settled?.label).toBe('Put away')
  expect(panel.panel.isFieldLost).toBe(false)
  panel.press('u')
  settled(panel)
  expect(rowOn(panel, row)).toMatchObject({ settled: null, isSelected: true })
})

test('every empty tab lists the same projects, and a change of tab moves nothing under its heading', async () => {
  const panel = await onEmptyPage([
    [WORKER, { asks: ['d11'] }],
    [LEAD, { hasStatus: true }],
  ])
  const list = () => ({
    blocks: shown(panel).slice(1),
    drawn: textOf(found(panel.paint(), 'row scoped:' + keyOf(WORKER) + '/d11')),
  })
  const onAsks = list()
  expect(onAsks.blocks).toEqual([scopedRow(WORKER, 'd11'), ...listedBut('t7')])

  for (const tab of ['findings', 'prs', 'overview'] as const) {
    toTab(panel, tab)
    settled(panel)
    expect(list()).toEqual(onAsks)
  }
})

test('a row opened on one empty tab is open on the next', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  openRow(panel, row)
  toTab(panel, 'prs')
  settled(panel)
  expect(rowOn(panel, row).isSelected).toBe(true)
  panel.click(buttonOf(panel, row, 'Flick'))
  await panel.settle()
  sentOnlyTo(WORKER, 'd11')
})

test('a press on a project opens its page, and one on the page’s own project shows its Status', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  pressProject(panel, 't1')
  settled(panel)
  expect(panel.panel.page.ui.tab).toBe('overview')
  expect(listedOn(panel, 't1').does).toBe(null)

  pressProject(panel, 't8')
  settled(panel)
  expect(panel.panel.pages.top).toEqual({ is: 'session', key: keyOf(LEAD) })
})

test('the keys move through the projects, and enter does what a press does', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  panel.press('j')
  settled(panel)
  expect(rowOn(panel, scopedRow(WORKER, 'd11')).isSelected).toBe(true)
  panel.press('j')
  settled(panel)
  expect(listedOn(panel, 'box-2-t1').isSelected).toBe(true)
  expect(rowOn(panel, scopedRow(WORKER, 'd11')).isSelected).toBe(false)
  panel.press('enter')
  settled(panel)
  expect(panel.panel.pages.top).toEqual({ is: 'session', key: keyOf(SAME_ID) })
})

test('a question that arrives in a quiet project shows its mark there and opens in place, and no row moves until the pane comes back in sight', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const before = shown(panel)
  save(SAME_ID, { asks: ['d12'], at: now() - 60 * MINUTE })
  await reread(panel)
  settled(panel)
  expect(shown(panel)).toEqual(before)
  expect(listedOn(panel, 'box-2-t1').mark?.text).toBe('?')

  pressProject(panel, 'box-2-t1')
  settled(panel)
  const arrived = scopedRow(SAME_ID, 'd12')
  expect(shown(panel)).toEqual([HERE_EMPTY, scopedRow(WORKER, 'd11'), arrived, 'listed t1', 'listed t8'])
  expect(rowOn(panel, arrived).isSelected).toBe(true)

  openRow(panel, arrived)
  await changedWhileHidden(panel, () => save(WORKER))
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, arrived, ...listedBut('box-2-t1')])
})

test('a step that finishes elsewhere changes its own project only', async () => {
  const panel = await onEmptyPage([
    [WORKER, { hasStatus: true }],
    [LEAD, { hasStatus: true }],
  ])
  const blocks = () => panel.panel.blocks.map(b => [b.id, JSON.stringify(b)] as const)
  const before = new Map(blocks())
  const file = JSON.parse(sessionFiles.get(pathOf(WORKER)) ?? '')
  const { milestones } = file.session.ledger.overview
  milestones.find((m: { status: string }) => m.status !== 'done').status = 'done'
  sessionFiles.set(pathOf(WORKER), JSON.stringify(file))
  await reread(panel)
  settled(panel)

  expect(blocks().map(([id]) => id)).toEqual([...before.keys()])
  expect(
    blocks()
      .filter(([id, block]) => before.get(id) !== block)
      .map(([id]) => id),
  ).toEqual([listedOn(panel, 't7').id])
})

test('Not now puts an open question away with an Undo and sends nothing, and its project then shows what it does', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  expect(textOf(panel.paint())).not.toContain('Not now')
  openRow(panel, row)

  panel.press('n')
  settled(panel)
  expect(rowOn(panel, row).settled?.label).toBe('Put away')
  panel.press('u')
  settled(panel)
  expect(rowOn(panel, row)).toMatchObject({ settled: null, isSelected: true })

  panel.click(labelled(panel, 'Not now'))
  later(20_000)
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, 'listed t7', ...listedBut('t7')])
  await panel.settle()
  expect(pressesSent()).toEqual([])
})

test('a question put away stays away after Herdr restarts, and still waits on All', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  openRow(panel, row)
  panel.press('n')
  later(20_000)
  settled(panel)
  expect(shown(panel)).not.toContain(row)

  const { shared } = copyPlace
  const other = await openedOn(HERE)
  copyPlace.shared = shared
  for (const a of [HERE, LEAD, SAME_ID]) save(a)
  save(WORKER, { asks: ['d11'] })
  await reread(other)
  toTab(other, 'needsYou')
  settled(other)
  expect(shown(other)).toContain('listed t7')
  expect(shown(other)).not.toContain(row)
  toAll(other)
  buttonOf(other, row, 'Flick')
})

test('an agent put away comes back once it stops again, and offers no Not now when Herdr does not say when it stopped', async () => {
  const panel = await onEmptyPage([])
  const blocked = `row scoped-blocked ${WORKER.address}`
  const reports = async (status: string, since: number | null) => {
    const others = [LEAD, SAME_ID].map(a => terminalOf(a))
    setExtraTerminals([...others, { ...terminalOf(WORKER), status, since }])
    await changedWhileHidden(panel, () => {})
    settled(panel)
    return shown(panel).includes(blocked)
  }
  expect(await reports('blocked', 1)).toBe(true)
  openRow(panel, blocked)
  panel.press('n')
  later(20_000)
  expect(await reports('blocked', 1)).toBe(false)

  await reports('working', 2)
  expect(await reports('blocked', 3)).toBe(true)
  openRow(panel, blocked)
  expect(textOf(panel.paint())).toContain('Not now')
  openRow(panel, blocked)
  expect(await reports('blocked', null)).toBe(true)
  openRow(panel, blocked)
  expect(textOf(panel.paint())).not.toContain('Not now')
})

test('a question put away in one panel goes from another that is open', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  openRow(panel, row)
  panel.press('n')
  const putAwayInOther = new Map(copyPlace.shared)
  panel.press('u')
  later(20_000)
  settled(panel)
  panel.press('j')
  settled(panel)
  expect(shown(panel)).toContain(row)

  copyPlace.shared = putAwayInOther
  for (let draws = 0; draws < 10; draws++) panel.drawAsked()
  settled(panel)
  expect(shown(panel)).not.toContain(row)
})

test('a coordinator’s empty tab lists the projects while a session it runs waits at a prompt', async () => {
  const panel = await openedOn(LEAD)
  for (const a of [LEAD, HERE, SAME_ID]) save(a)
  save(WORKER, { permission: 'npm test' })
  await reread(panel)
  toTab(panel, 'findings')
  settled(panel)
  expect(shown(panel)[0]).toEqual(['Nothing found in t8', null])
  expect(shown(panel).slice(2)).toEqual(listedBut('t7'))
})
