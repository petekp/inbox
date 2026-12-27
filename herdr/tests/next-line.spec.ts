import { beforeEach, expect, test } from 'bun:test'

import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { demoSession } from '../../core/view/demo'
import { DOT } from '../../core/view/rows'
import { emptySession } from '../../core/view/session-files'
import type { Session } from '../../types'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  changedWhileHidden,
  found,
  keyOf,
  later,
  now,
  openedOn,
  pathOf,
  reread,
  startedAfresh,
  toTab,
  type Agent,
  type Panel,
} from './agents'
import { AGENT, NOW } from './fixtures'
import { allOf, sessionFiles, type Painted } from './gpui-stand-in'

beforeEach(startedAfresh)

const NAMES = [LEAD, SAME_ID, WORKER]
const MINUTE = 60_000
const demo = demoSession(NOW, AGENT)

function save(a: Agent, session: Session) {
  const envelope = {
    host: 'claude-code' as const,
    agent: AGENT,
    sessionId: a.id,
    writtenAt: now(),
    remoteActions: REMOTE_ACTIONS,
    terminal: a.address.replace(/^.*\//, ''),
  }
  sessionFiles.set(pathOf(a), JSON.stringify(herdrEnvelope(envelope, session)))
}

function holding(rows: { task?: number; issue?: number }): Session {
  const base = emptySession()
  const [task] = demo.ledger.items.filter(i => i.kind === 'task')
  const [issue] = demo.ledger.findings.filter(f => f.kind === 'issue')
  if (!task || !issue) throw new Error('the demo has no task or no issue')
  const items = rows.task === undefined ? [] : [{ ...task, at: rows.task }]
  const findings = rows.issue === undefined ? [] : [{ ...issue, at: rows.issue }]

  return { ...base, ledger: { ...base.ledger, items, findings } }
}

async function onEmptyPage(waiting: Agent, rows: Parameters<typeof holding>[0]): Promise<Panel> {
  const panel = await openedOn(HERE)
  for (const a of [HERE, ...NAMES]) save(a, a === waiting ? holding(rows) : emptySession())
  await reread(panel)
  panel.paint()
  return panel
}

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')
const titleOf = (panel: Panel) => textOf(found(panel.paint(), 'page-title'))
const lineIn = (root: Painted) => allOf(root).find(n => /^next empty \w+ /.test(n.id ?? ''))
function lineOn(panel: Panel): Painted {
  const line = lineIn(panel.paint())
  if (line === undefined) throw new Error('the tab points to no session')
  return line
}

const tabs = {
  needsYou: { rowsAt: (at: number) => ({ task: at }), heading: 'Waiting in another session', what: `1 task${DOT}38m` },
  findings: { rowsAt: (at: number) => ({ issue: at }), heading: 'Finds in another session', what: '1 issue' },
} as const

for (const tab of ['needsYou', 'findings'] as const)
  test(`an empty ${tab} tab names the next session, whose press opens it on that tab, and Back returns`, async () => {
    const { rowsAt, heading, what } = tabs[tab]
    const panel = await onEmptyPage(WORKER, rowsAt(now() - 38 * MINUTE))
    const ownName = titleOf(panel)
    toTab(panel, tab)
    later(1_000)
    expect(textOf(panel.paint())).toContain(heading)
    expect(textOf(lineOn(panel))).toBe(`${WORKER.address}${what}`)

    panel.click(lineOn(panel), {}, 2)
    expect(titleOf(panel)).toBe(ownName)
    panel.click(lineOn(panel))
    await panel.settle()
    expect([titleOf(panel), panel.panel.page.ui.tab]).toEqual([WORKER.address, tab])

    panel.click(found(panel.paint(), 'back'))
    expect([titleOf(panel), panel.panel.page.ui.tab]).toEqual([ownName, tab])
    expect(panel.panel.pages.stack.leftKey).toBe(keyOf(WORKER))
    expect(lineOn(panel).id).toContain(keyOf(WORKER))
  })

test('Finds opens on Finds though a task waits in that session, also when its page was kept from before', async () => {
  const panel = await onEmptyPage(WORKER, { task: now() - MINUTE, issue: now() - MINUTE })
  for (const tab of ['findings', 'needsYou', 'findings'] as const) {
    toTab(panel, tab)
    later(1_000)
    panel.click(lineOn(panel))
    await panel.settle()
    expect([titleOf(panel), panel.panel.page.ui.tab]).toEqual([WORKER.address, tab])
    panel.click(found(panel.paint(), 'back'))
  }
})

test('with nothing waiting in another session, an empty tab names none', async () => {
  const panel = await onEmptyPage(HERE, {})
  for (const tab of ['needsYou', 'findings'] as const) {
    toTab(panel, tab)
    expect(lineIn(panel.paint())).toBeUndefined()
    expect(textOf(panel.paint())).not.toContain('another session')
  }
})

test('a line under the pointer keeps its session until the pointer leaves, and its press still opens the page', async () => {
  const panel = await onEmptyPage(WORKER, { task: now() - MINUTE })
  toTab(panel, 'needsYou')
  later(1_000)
  const hover = (isOver: boolean) => lineOn(panel).hovered?.(isOver, panel.cx)
  const moveOn = async () => {
    save(WORKER, emptySession())
    save(SAME_ID, holding({ task: now() - MINUTE }))
    await reread(panel)
    later(1_000)
  }
  hover(true)
  await moveOn()
  expect(lineOn(panel).id).toContain(keyOf(WORKER))

  hover(false)
  panel.paint()
  later(1_000)
  panel.paint()
  later(1_000)
  expect(lineOn(panel).id).toContain(keyOf(SAME_ID))

  save(WORKER, holding({ task: now() - 2 * MINUTE }))
  await reread(panel)
  panel.paint()
  later(1_000)
  panel.paint()
  later(1_000)
  hover(true)
  await moveOn()
  panel.click(lineOn(panel))
  await panel.settle()
  expect([titleOf(panel), panel.panel.page.ui.tab]).toEqual([WORKER.address, 'needsYou'])
})

for (const isUsed of [false, true])
  test(`a pane back in sight${isUsed ? ' and used at once' : ''} points to the session that waits now, though the pointer was over the line`, async () => {
    const panel = await onEmptyPage(WORKER, { task: now() - MINUTE })
    toTab(panel, 'needsYou')
    later(1_000)
    lineOn(panel).hovered?.(true, panel.cx)
    const change = () => {
      save(WORKER, emptySession())
      save(SAME_ID, holding({ task: now() - MINUTE }))
    }
    await changedWhileHidden(panel, change, () => isUsed && panel.panel.sight.used(now()))
    later(1_000)
    panel.paint()
    later(1_000)
    expect(lineOn(panel).id).toContain(keyOf(SAME_ID))
  })

test('a pointer that moves on the line after the pane was hidden holds it again', async () => {
  const panel = await onEmptyPage(WORKER, { task: now() - MINUTE })
  toTab(panel, 'needsYou')
  later(1_000)
  lineOn(panel).hovered?.(true, panel.cx)
  await changedWhileHidden(panel, () => {})
  later(1_000)
  lineOn(panel).pointer?.({}, panel.cx)
  save(SAME_ID, holding({ task: now() - 60 * MINUTE }))
  await reread(panel)
  panel.paint()
  later(1_000)
  expect(lineOn(panel).id).toContain(keyOf(WORKER))
})

test('a page drawn at rest for a read still holds the line under the pointer until the pointer leaves', async () => {
  const panel = await onEmptyPage(WORKER, { task: now() - MINUTE })
  toTab(panel, 'needsYou')
  later(1_000)
  await changedWhileHidden(panel, () => {})
  panel.panel.steps.acted()
  lineOn(panel).hovered?.(true, panel.cx)
  panel.panel.sight.readsStarted([keyOf(HERE)], now())
  save(SAME_ID, holding({ task: now() - 60 * MINUTE }))
  await reread(panel)
  panel.paint()
  later(1_000)
  expect(lineOn(panel).id).toContain(keyOf(WORKER))

  lineOn(panel).hovered?.(false, panel.cx)
  panel.paint()
  later(1_000)
  panel.paint()
  later(1_000)
  expect(lineOn(panel).id).toContain(keyOf(SAME_ID))
})
