import { beforeEach, expect, test } from 'bun:test'

import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import type { Session } from '../../types'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  buttonOf,
  changedWhileHidden,
  found,
  later,
  now,
  openedOn,
  pathOf,
  reread,
  scopedRow,
  sentOnlyTo,
  startedAfresh,
  toTab,
  goTo,
  pressesSent,
  type Agent,
  type Panel,
} from './agents'
import { AGENT, NOW } from './fixtures'
import { allOf, sessionFiles, type Painted } from './gpui-stand-in'

beforeEach(startedAfresh)

const MINUTE = 60_000
const demo = demoSession(NOW, AGENT)

type Waiting = { asks?: readonly string[]; finds?: readonly string[]; at?: number; permission?: string }

function save(a: Agent, { asks = [], finds = [], at = now() - MINUTE, permission }: Waiting = {}) {
  const base = emptySession()
  const items = demo.ledger.items.filter(i => asks.includes(i.id)).map(i => ({ ...i, at }))
  const findings = demo.ledger.findings.filter(f => finds.includes(f.id)).map(f => ({ ...f, at }))
  const session: Session = { ...base, ledger: { ...base.ledger, items, findings } }
  const envelope = {
    host: 'claude-code' as const,
    agent: AGENT,
    sessionId: a.id,
    writtenAt: now(),
    remoteActions: REMOTE_ACTIONS,
    terminal: a.address.replace(/^.*\//, ''),
    ...(permission && { openDialog: 'permission' as const, openDialogText: permission }),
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
  expect(rowOn(panel, first).settled?.label).toBe('Sending: Flick')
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

test('a session at a permission prompt shows as a row that says it waits in its terminal', async () => {
  const panel = await onEmptyPage([[WORKER, { permission: 'npm test' }]])
  const root = panel.paint()
  expect(textOf(root)).toContain('Allow npm test?')
  expect(textOf(root)).toContain('Waits in its terminal')
  expect(shown(panel).slice(0, 2)).toEqual([HERE_EMPTY, 'Next, in t7'])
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
  expect(rowOn(panel, first).settled?.label).toBe('Sending: Flick')
  panel.press('u')
  await panel.settle()
  expect(pressesSent().length).toBe(sent + 1)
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
