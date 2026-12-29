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
  later,
  now,
  openedOn,
  paintUpdate,
  pathOf,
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
    ledger: { ...base.ledger, items, findings, ...(hasStatus && { overview: demo.ledger.overview }) },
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
    if (b.kind === 'heading') return b.text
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

const HERE_EMPTY = ['Nothing needed in this session', null]

test('an empty Asks tab leads with the next session’s ask, which opens in place, and its answer goes to that session', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11', 'd12'] }]])
  const [first, second] = [scopedRow(WORKER, 'd11'), scopedRow(WORKER, 'd12')]
  const ownName = titleOf(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, 'Next, in t7', first])
  expect(rowOn(panel, first).isSelected).toBe(false)

  panel.click(buttonOf(panel, first, 'Flick'))
  expect(titleOf(panel)).toBe(ownName)
  expect(shown(panel)).toEqual([HERE_EMPTY, 'Next, in t7', first])
  expect(rowOn(panel, first).settled?.label).toBe('↳ Sending: Flick')
  await panel.settle()
  sentOnlyTo(WORKER, 'd11')

  save(WORKER, { asks: ['d12'] })
  await reread(panel)
  settled(panel)
  later(10_000)
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, 'Next, in t7', second])
  expect(rowOn(panel, second).isSelected).toBe(false)
})

test('an empty Finds tab leads with the next session’s issue, ahead of an older opportunity', async () => {
  const issue = demo.ledger.findings.find(f => f.kind === 'issue')
  const opportunity = demo.ledger.findings.find(f => f.kind === 'opportunity')
  if (!issue || !opportunity) throw new Error('the demo has no issue or no opportunity')
  const older = { finds: [opportunity.id], at: now() - 60 * MINUTE }
  const panel = await onEmptyPage(
    [
      [SAME_ID, older],
      [WORKER, { finds: [issue.id] }],
    ],
    'findings',
  )

  expect(shown(panel)).toEqual([['No findings in this session', null], 'Next, in t7', scopedRow(WORKER, issue.id)])
})

test('the page glides when its own last row leaves and the next session’s row takes its place', async () => {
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
  expect(shown(panel)).toEqual([HERE_EMPTY, 'Next, in t7', next])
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

test('a coordinator’s empty Finds shows another session’s finding while a session it runs waits at a prompt', async () => {
  const issue = demo.ledger.findings.find(f => f.kind === 'issue')
  if (!issue) throw new Error('the demo has no issue')
  const panel = await openedOn(LEAD)
  const { 'fleet.parent': _, ...labels } = terminalOf(SAME_ID).labels
  setExtraTerminals([terminalOf(LEAD), { ...terminalOf(SAME_ID), labels }, terminalOf(WORKER)])
  for (const a of [LEAD, HERE]) save(a)
  save(WORKER, { permission: 'npm test' })
  save(SAME_ID, { finds: [issue.id] })
  await reread(panel)
  toTab(panel, 'findings')
  settled(panel)

  expect(shown(panel)).toContain(scopedRow(SAME_ID, issue.id))
})

test('a reply on the next session’s row stays open while the page’s own file can’t be read', async () => {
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
  expect(shown(panel).slice(0, 2)).toEqual([HERE_EMPTY, 'Next, in t7'])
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

test('a session whose own question dialog is open shows as a row that says, before it is opened, that it waits in its terminal', async () => {
  const panel = await onEmptyPage([[WORKER, { question: 'Which port?' }]])
  const drawn = textOf(panel.paint())
  expect(drawn).toContain('Which port?')
  expect(drawn).toContain('Waits in its terminal')
})

test('with nothing waiting in any session, the tab says so, and explains itself only until a session has had an ask', async () => {
  const panel = await onEmptyPage([])
  expect(shown(panel)).toEqual([
    ['Nothing needed yet', "Claude's questions and the tasks only you can do show up here."],
  ])

  save(WORKER, { asks: ['d11'] })
  await reread(panel)
  settled(panel)
  const [asked] = demo.ledger.items
  if (!asked) throw new Error('the demo has no ask')
  const base = emptySession()
  const file = JSON.parse(sessionFiles.get(pathOf(WORKER)) ?? '')
  const closed = [{ ...asked, outcome: 'Pinch', closedAt: now() }]
  file.session.ledger = { ...base.ledger, closed }
  sessionFiles.set(pathOf(WORKER), JSON.stringify(file))
  await reread(panel)
  settled(panel)
  later(10_000)
  settled(panel)
  expect(shown(panel)).toEqual([['Nothing needed in any session', 'No sessions are working.']])

  await panel.settle()
  save(WORKER)
  await reread(panel)
  settled(panel)
  expect(shown(panel)).toEqual([['Nothing needed in any session', 'No sessions are working.']])
})

test('the row stays the next one while another session’s ask arrives, until the pane comes back in sight', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  save(SAME_ID, { asks: ['d11'], at: now() - 60 * MINUTE })
  await reread(panel)
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, 'Next, in t7', scopedRow(WORKER, 'd11')])

  await changedWhileHidden(panel, () => save(WORKER))
  settled(panel)
  expect(shown(panel).at(-1)).toBe(scopedRow(SAME_ID, 'd11'))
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

test('the next row is picked again as the pane comes back in sight, though the one shown still waits', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  await changedWhileHidden(panel, () => save(SAME_ID, { asks: ['d11'], at: now() - 60 * MINUTE }))
  settled(panel)
  expect(shown(panel).at(-1)).toBe(scopedRow(SAME_ID, 'd11'))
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

test('Not now puts the next row away with an Undo and sends nothing, and the next session’s row takes its place', async () => {
  const panel = await onEmptyPage([
    [WORKER, { asks: ['d11'], at: now() - 60 * MINUTE }],
    [SAME_ID, { asks: ['d12'] }],
  ])
  const [first, second] = [scopedRow(WORKER, 'd11'), scopedRow(SAME_ID, 'd12')]
  expect(textOf(panel.paint())).toContain('Not now')

  panel.press('n')
  settled(panel)
  expect(rowOn(panel, first).settled?.label).toBe('Put away')
  panel.press('u')
  settled(panel)
  expect(rowOn(panel, first)).toMatchObject({ settled: null, isSelected: true })

  const notNow = allOf(panel.paint()).find(n => n.label === 'Not now')
  if (!notNow) throw new Error('Not now is not drawn')
  panel.click(notNow)
  settled(panel)
  expect(rowOn(panel, first).settled?.label).toBe('Put away')
  later(20_000)
  settled(panel)
  expect(shown(panel).at(-1)).toBe(second)
  expect(rowOn(panel, second).isSelected).toBe(false)
  await panel.settle()
  expect(pressesSent()).toEqual([])
})

test('Not now on a row with its reply field open keeps the words and leaves the keys with the list', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  buttonOf(panel, row, 'Flick')
  panel.press('t')
  panel.paint()
  const { input } = panel.panel
  if (!input) throw new Error('no reply is open')
  typeIn(input.state, 'Ship it')
  settled(panel)

  const notNow = allOf(panel.paint()).find(n => n.label === 'Not now')
  if (!notNow) throw new Error('Not now is not drawn')
  panel.click(notNow)
  settled(panel)
  expect(rowOn(panel, row).settled?.label).toBe('Put away')
  expect(panel.panel.isFieldLost).toBe(false)
  panel.press('u')
  settled(panel)
  expect(rowOn(panel, row)).toMatchObject({ settled: null, isSelected: true })
})

test('a row put away stays away after Herdr restarts, and still waits on All', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  panel.press('n')
  later(20_000)
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY])

  const { shared } = copyPlace
  const other = await openedOn(HERE)
  copyPlace.shared = shared
  for (const a of [HERE, LEAD, SAME_ID]) save(a)
  save(WORKER, { asks: ['d11'] })
  await reread(other)
  toTab(other, 'needsYou')
  settled(other)
  expect(shown(other)).toEqual([HERE_EMPTY])
  toAll(other)
  buttonOf(other, scopedRow(WORKER, 'd11'), 'Flick')
})

test('an agent put away comes back once it stops again, and offers no Not now when Herdr does not say when it stopped', async () => {
  const panel = await onEmptyPage([])
  const blocked = `row scoped-blocked ${WORKER.address}`
  const reports = async (status: string, since: number | null) => {
    const others = [LEAD, SAME_ID].map(a => terminalOf(a))
    setExtraTerminals([...others, { ...terminalOf(WORKER), status, since }])
    await reread(panel)
    settled(panel)
    return shown(panel).at(-1)
  }
  expect(await reports('blocked', 1)).toBe(blocked)
  panel.press('n')
  later(20_000)
  expect(await reports('blocked', 1)).not.toBe(blocked)

  await reports('working', 2)
  expect(await reports('blocked', 3)).toBe(blocked)
  expect(textOf(panel.paint())).toContain('Not now')
  expect(await reports('blocked', null)).toBe(blocked)
  expect(textOf(panel.paint())).not.toContain('Not now')
})

test('a row put away in one panel goes from another that is open', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  panel.press('n')
  const putAwayInOther = new Map(copyPlace.shared)
  panel.press('u')
  later(20_000)
  settled(panel)
  expect(shown(panel)).toContain(row)

  const page = panel.panel.steps.onScreen
  copyPlace.shared = putAwayInOther
  for (let draws = 0; draws < 10; draws++) panel.drawAsked()
  expect(panel.panel.steps.onScreen === page).toBe(false)
  expect(shown(panel)).toEqual([HERE_EMPTY])
})
