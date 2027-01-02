import { beforeEach, expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { choiceId } from '../../core/domain/choices'
import { REMOTE_ACTIONS, RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { DECIDED_ID } from '../../core/view/decided-line'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import { SETTLED_MS } from '../../core/view/timing'
import { contractSessions } from '../../tests/view-contract-sessions'
import type { Help, Session, Stop } from '../../types'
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
  folderOf,
  found,
  goTo,
  keyOf,
  later,
  now,
  openByName,
  openFromAsk,
  openedOn,
  pageRow,
  paintPage,
  paintUpdate,
  pathOf,
  placeOf,
  pressesSent,
  reread,
  scopedRow,
  sentOnlyTo,
  startedAfresh,
  toAll,
  toTab,
} from './agents'
import { START_BY_MS } from '../src/out'
import { AGENT, NOW, dismissedSession } from './fixtures'
import { allOf, copiedByLook, copyPlace, hostTasks, openedByLook, sessionFiles } from './gpui-stand-in'
import { finishSlide } from './page-slides'

beforeEach(startedAfresh)

const STOP: Stop = {
  kind: 'api-error',
  apiError: { cause: 'overloaded', text: null },
  detail: 'overloaded_error',
  resets: null,
  at: NOW - 5_000,
}

function save(a: Agent, session: Session, remoteActions = REMOTE_ACTIONS as readonly string[]) {
  const from = {
    host: 'claude-code' as const,
    agent: AGENT,
    sessionId: a.id,
    writtenAt: now(),
    remoteActions,
  }
  sessionFiles.set(
    pathOf(a),
    JSON.stringify(
      herdrEnvelope({ ...from, terminal: a.address.replace(/^.*\//, '') }, { ...session, place: placeOf(a) }),
    ),
  )
}

const agesOn = (panel: Panel, rowIds: readonly string[]) => {
  paintPage(panel)
  return rowIds
    .map(id => panel.panel.blocks.find(b => b.kind === 'row' && `row ${b.id}` === id))
    .map(b => b?.kind === 'row' && b.age)
}

test('a row whose press got a reply shows the age of that press on its own page, on its supervisor’s page and on All', async () => {
  const demo = demoSession(now(), AGENT)
  const at = now() - 2 * 60_000
  const press = {
    kind: 'talk' as const,
    text: 'Explain',
    action: 'explain',
    at,
    turnsStarted: 1,
    repliedAt: at + 1_000,
  }
  const quiet = { ...demo, ledger: { ...demo.ledger, items: [], findings: [] }, lastActions: {} }
  const panel = await openedOn(WORKER)
  for (const a of [LEAD, HERE, SAME_ID]) save(a, quiet)
  save(WORKER, { ...demo, lastActions: { d11: press, d21: press } })
  await reread(panel)
  panel.run([{ type: 'show-tab', tab: 'needsYou' }])
  expect(agesOn(panel, [pageRow('d11')])).toEqual(['2m'])
  panel.run([{ type: 'show-tab', tab: 'findings' }])
  expect(agesOn(panel, [pageRow('d21')])).toEqual(['2m'])

  await goTo(panel, LEAD)
  panel.run([{ type: 'show-tab', tab: 'needsYou' }])
  expect(agesOn(panel, [scopedRow(WORKER, 'd11')])).toEqual(['2m'])
  panel.run([{ type: 'show-tab', tab: 'findings' }])
  expect(agesOn(panel, [scopedRow(WORKER, 'd21')])).toEqual(['2m'])
  toAll(panel)
  expect(agesOn(panel, [scopedRow(WORKER, 'd11')])).toEqual(['2m'])
})

const idsOn = (panel: Panel) => allOf(paintPage(panel)).flatMap(n => (n.id ? [n.id] : []))
const textOn = (panel: Panel, root = paintPage(panel)) => allOf(root).flatMap(n => (n.text ? [n.text] : []))
const sendOn = (panel: Panel) => {
  const send = allOf(paintPage(panel)).find(n => n.label === 'Send')
  if (send === undefined) throw new Error('Send is not drawn')

  return send
}
const openRows = (panel: Panel) => panel.panel.blocks.flatMap(b => (b.kind === 'row' && b.isSelected ? [b.id] : []))
const rowIdOf = (id: string) => id.replace(/^row /, '')
const isOpenOn = (panel: Panel, row: string) => {
  panel.paint()
  return panel.panel.blocks.some(b => b.kind === 'row' && b.id === rowIdOf(row) && b.isSelected && !b.isCollapsed)
}
const OWN = pageRow('d11')
const OTHER = scopedRow(WORKER, 'd11')

test('a coordinator’s page has four tabs, and enter on a row of another session opens that session', async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  openByName(panel, LEAD)

  expect(idsOn(panel).filter(id => id.startsWith('tab ') && id !== 'tab words')).toEqual([
    'tab overview',
    'tab needsYou',
    'tab findings',
    'tab prs',
  ])

  openFromAsk(panel, WORKER)
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(WORKER))
})

test('a press on a Status step of a coordinator brings the question of a session it runs into view, open', async () => {
  const panel = await openedOn(LEAD)
  save(LEAD, emptySession())
  await reread(panel)
  toTab(panel, 'overview')
  panel.paint()
  later(1_000)
  const view = allOf(paintPage(panel)).find(n => n.label === 'View question')
  if (view === undefined) throw new Error('View question is not drawn')
  panel.click(view)
  panel.paint()

  expect(panel.panel.page.ui.tab).toBe('needsYou')
  expect(openRows(panel)).toHaveLength(1)
  expect(openRows(panel)[0]).toStartWith('scoped:')
})

test('a read that brings new asks leaves a coordinator’s page on the tab it shows, with nothing of its own there', async () => {
  const panel = await openedOn(LEAD)
  save(LEAD, emptySession())
  await reread(panel)
  toTab(panel, 'findings')
  panel.paint()
  later(60_000)
  save(LEAD, { ...demoSession(NOW, AGENT), ledger: { ...demoSession(NOW, AGENT).ledger, findings: [] } })
  await reread(panel)
  panel.paint()
  expect(panel.panel.page.ui.tab).toBe('findings')
  toTab(panel, 'needsYou')
  expect(idsOn(panel)).toContain(OWN)
})

test('a visit to a coordinator’s PRs tab builds its PRs once, however many draws measure them', async () => {
  const panel = await openedOn(LEAD)
  toTab(panel, 'prs')
  const built = new Map<string, Set<unknown>>()
  for (let draws = 0; draws < 10; draws += 1) {
    const root = panel.paint()
    panel.measure(() => ({ width: 300, height: 40 }), root)
    await panel.settle()
    for (const b of panel.panel.blocks) if (b.kind === 'row') built.set(b.id, (built.get(b.id) ?? new Set()).add(b))
  }
  expect(built.size).toBeGreaterThan(1)
  expect(new Set([...built.values()].map(blocks => blocks.size))).toEqual(new Set([1]))
})

test('one row is open at a time on a coordinator’s page, its own or another session’s, and a click on it closes it', async () => {
  const panel = await openedOn(LEAD)
  toTab(panel, 'needsYou')
  panel.paint()
  const own = openRows(panel)
  expect(own).toHaveLength(1)

  panel.click(found(panel.paint(), OTHER))
  panel.paint()
  expect(openRows(panel)).toEqual([rowIdOf(OTHER)])

  panel.click(found(panel.paint(), OWN))
  panel.paint()
  expect(openRows(panel)).toEqual([rowIdOf(OWN)])

  for (const row of [OWN, OTHER]) {
    if (row === OTHER) panel.click(found(panel.paint(), row))
    expect(isOpenOn(panel, row)).toBe(true)
    panel.click(found(panel.paint(), row))
    expect(isOpenOn(panel, row)).toBe(false)
    panel.click(found(panel.paint(), row), {}, 2)
    expect(isOpenOn(panel, row)).toBe(true)
    panel.click(found(panel.paint(), row), {}, 3)
    expect(isOpenOn(panel, row)).toBe(false)
  }
})

test('j and k step through the coordinator’s own rows and those of its sessions, and come back to the first', async () => {
  const panel = await openedOn(LEAD)
  toTab(panel, 'needsYou')
  panel.paint()
  const rows = panel.panel.blocks.flatMap(b => (b.kind === 'row' && b.isSelectable ? [b.id] : []))
  const seen = rows.map(() => {
    panel.press('j')
    panel.paint()
    return openRows(panel)
  })

  expect(new Set(rows).size).toBe(rows.length)
  expect(rows.some(id => id.startsWith('scoped:'))).toBe(true)
  expect(seen.flat().sort()).toEqual([...rows].sort())
})

test('a reply on another session’s row closes the coordinator’s own field, keeps its draft, and reaches that session', async () => {
  const panel = await openedOn(LEAD)
  panel.click(buttonOf(panel, OWN, 'Reply'))
  panel.panel.page.apply([{ type: 'edit-draft', id: 'd11', text: 'Harbor first' }], panel.cx as never)
  panel.click(buttonOf(panel, OTHER, 'Dismiss'))
  await panel.settle()

  const { typing, drafts } = panel.panel.page.ui
  expect([typing, drafts.d11?.text]).toEqual([null, 'Harbor first'])
  sentOnlyTo(WORKER, 'd11')
})

test('words typed on a choice of the coordinator stay on its page once the choice was seen, and enter sends them', async () => {
  const panel = await openedOn(LEAD)
  const found = contractSessions(NOW, AGENT).find(s => s.name.startsWith('agent decided alone'))
  const overview = found?.session.ledger.overview
  const [choice, other] = overview?.decided ?? []
  if (!found || !overview || !choice || !other) throw new Error('no contract session has two choices made alone')
  const seenAt = (decidedSeenAt: number): Session => ({
    ...found.session,
    presence: { ...found.session.presence, back: null },
    ledger: { ...found.session.ledger, overview: { ...overview, decidedSeenAt } },
  })
  const id = choiceId(choice)
  save(LEAD, seenAt(choice.at - 1), RESUMING_REMOTE_ACTIONS)
  await reread(panel)
  toTab(panel, 'overview')
  panel.panel.page.apply(
    [DECIDED_ID, id].map(fold => ({ type: 'status-fold', id: fold, isOpen: true }) as const),
    panel.cx as never,
  )
  const buttons = allOf(paintPage(panel)).filter(n => n.label === 'Change this')
  const change = buttons.at(-1)
  if (change === undefined) throw new Error('Change this is not drawn')
  panel.click(change)
  expect(panel.panel.page.ui.typing).toBe(id)
  panel.panel.page.apply([{ type: 'edit-draft', id, text: 'Keep the photos' }], panel.cx as never)

  await changedWhileHidden(panel, () => save(LEAD, seenAt(NOW), RESUMING_REMOTE_ACTIONS))
  paintUpdate(panel)
  const page = textOn(panel).join('').replace(/\s/g, ' ')
  expect(page).toContain(choice.what)
  expect(page).not.toContain(other.what)
  panel.click(sendOn(panel))
  const sending = textOn(panel, activePage(paintUpdate(panel)))
    .join('')
    .replace(/\s/g, ' ')
  expect(sending).toContain('Sending: Keep the photos')
  expect(sending).toContain('Cancel')
  expect(sending).not.toContain('Change this')
  await panel.settle()
  sentOnlyTo(LEAD, id)
})

test('a coordinator’s tabs count what waits in a session it runs as that session’s own page does', async () => {
  const panel = await openedOn(LEAD)
  save(LEAD, emptySession())
  save(SAME_ID, emptySession())
  const demo = demoSession(NOW, AGENT)
  const findings = demo.ledger.findings.map(f => ({ ...f, id: `${f.id}-worker` }))
  save(WORKER, { ...demo, stop: STOP, ledger: { ...demo.ledger, findings } })
  await reread(panel)
  panel.paint()
  later(1_000)
  await panel.settle()
  panel.paint()
  const counts = () =>
    ['needsYou', 'findings', 'prs'].map(tab => allOf(found(panel.paint(), `tab ${tab}`)).flatMap(n => n.text ?? []))
  const onLead = counts()
  openByName(panel, WORKER)

  expect(onLead).toEqual(counts())
  expect(new Set(onLead.map(texts => texts.at(-1))).size).toBe(3)
})

test('Resume all on a coordinator’s page resumes its own stopped turn with those of its sessions', async () => {
  const panel = await openedOn(LEAD)
  for (const a of [LEAD, WORKER]) save(a, { ...emptySession(), stop: STOP })
  save(SAME_ID, emptySession())
  await reread(panel)
  toTab(panel, 'needsYou')
  panel.paint()
  const resumeAll = allOf(paintPage(panel)).find(n => n.label === 'Resume 2')
  if (resumeAll === undefined) throw new Error('Resume 2 is not drawn')
  panel.click(resumeAll)
  await panel.settle()

  expect(
    pressesSent()
      .map(p => p.folder)
      .sort(),
  ).toEqual([folderOf(LEAD), folderOf(WORKER)].sort())
  expect(
    allOf(paintPage(panel)).flatMap(n => (n.label?.startsWith('Resum') && !n.isDisabled ? [n.label] : [])),
  ).toEqual([])
})

test('a coordinator’s page never says that nothing is needed while a session it runs can’t be read', async () => {
  const panel = await openedOn(LEAD)
  sessionFiles.set(pathOf(WORKER), '{"format": 99}')
  await reread(panel)
  for (const tab of ['needsYou', 'findings', 'prs', 'overview'] as const) {
    toTab(panel, tab)
    expect(idsOn(panel).some(id => id.includes('page-banner-'))).toBe(true)
    expect(textOn(panel).join(' ')).not.toContain('All caught up')
  }
})

const HELPS: Help[] = [
  { kind: 'run', command: 'npm test', name: 'tests' },
  { kind: 'link', url: 'https://example.com/guide', name: 'guide' },
  { kind: 'open', path: '/work/plan.md' },
  { kind: 'terminal', command: 'npm login', name: 'sign-in' },
]
const PR_PAGE = 'https://github.com/acme/visor/pull/31'

function withSteps(id: string): Session {
  const demo = demoSession(NOW, AGENT)
  const items = demo.ledger.items
    .filter(i => i.id === id)
    .map(i => ({ ...i, context: 'It waits on acme/visor#31.', helps: HELPS }))
  return { ...demo, ledger: { ...demo.ledger, items, findings: [] } }
}

function pressesDrawn(panel: Panel, row: string) {
  const block = panel.panel.blocks.find(b => b.kind === 'row' && b.id === rowIdOf(row))
  if (block?.kind !== 'row') throw new Error(`${row} is not drawn`)
  return block.buttons.flatMap(({ label, hotkey, does }) => {
    const isAskedOnlyThere = does.is === 'press' && does.press.action === 'compare'
    return does.is === 'press' && !isAskedOnlyThere ? [[label, hotkey]] : []
  })
}

function pressesOn(panel: Panel, row: string) {
  buttonOf(panel, row, 'Reply')
  return pressesDrawn(panel, row)
}

for (const [kind, id] of [
  ['question', 'd11'],
  ['task', 'd16'],
] as const)
  test(`a ${kind} offers the steps of its own session’s page, in their order, on an empty tab, All and a coordinator’s page`, async () => {
    const panel = await openedOn(WORKER)
    for (const a of [HERE, LEAD, SAME_ID]) save(a, emptySession())
    save(WORKER, withSteps(id))
    await reread(panel)
    paintPage(panel)
    later(SETTLED_MS)
    const own = pressesOn(panel, pageRow(id))
    expect(own.map(([label]) => label)).toEqual(
      expect.arrayContaining(['Run tests', 'Open guide', 'Open plan.md', 'Copy sign-in', 'Open PR #31']),
    )

    const elsewhere = scopedRow(WORKER, id)
    const visits = [
      { open: () => goTo(panel, HERE), page: { is: 'session', key: keyOf(HERE) } },
      { open: () => toAll(panel), page: { is: 'all' } },
      { open: () => openByName(panel, LEAD), page: { is: 'session', key: keyOf(LEAD) } },
    ] as const
    for (const { open, page } of visits) {
      await open()
      finishSlide(panel)
      expect(panel.panel.pages.top).toEqual(page)
      later(SETTLED_MS)
      expect(pressesOn(panel, elsewhere)).toEqual(own)
      openedByLook.length = 0
      panel.click(buttonOf(panel, elsewhere, 'Open PR #31'))
      panel.click(buttonOf(panel, elsewhere, 'Open PR #31'))
      expect(textOn(panel).join(' ')).toContain('Opening PR #31…')
      await panel.settle()
      expect(textOn(panel).join(' ')).toContain('✓ Opened PR #31')
      expect(openedByLook).toEqual([PR_PAGE])
    }
    copiedByLook.length = 0
    panel.click(buttonOf(panel, elsewhere, 'Copy sign-in'))
    await panel.settle()
    expect(copiedByLook).toEqual(['npm login'])
    expect(pressesSent()).toEqual([])

    panel.click(buttonOf(panel, elsewhere, 'Run tests'))
    await panel.settle()
    sentOnlyTo(WORKER, id)
  })

const ELSEWHERE = scopedRow(WORKER, 'd16')
const OPEN_FAILED = 'Could not open PR #31: no browser'

async function openedElsewhere(go: (panel: Panel) => void | Promise<void>): Promise<Panel> {
  const panel = await openedOn(HERE)
  for (const a of [HERE, LEAD, SAME_ID]) save(a, emptySession())
  save(WORKER, withSteps('d16'))
  await reread(panel)
  await go(panel)
  return panel
}

async function refusedOnItsOwnPage(panel: Panel, why: string): Promise<Session> {
  if (panel.panel.pages.top.is === 'all') openByName(panel, WORKER)
  else await goTo(panel, WORKER)
  finishSlide(panel)
  later(SETTLED_MS)
  panel.click(buttonOf(panel, pageRow('d16'), 'Explain'))
  await panel.settle()
  const id = panel.panel.scopes.provider.entryOf(keyOf(WORKER))?.queue.outs.at(-1)?.pressId
  if (id === undefined) throw new Error('Explain is not out')
  return { ...withSteps('d16'), lastHerdrPress: { id, outcome: 'refused', why } }
}

async function failedInAnotherLook(_panel: Panel, reason: string): Promise<Session> {
  const last = { kind: 'handoff', action: 'type', text: 'Ship', reply: 'Ship', at: now(), turnsStarted: 0 } as const
  return { ...withSteps('d16'), lastActions: { d16: { ...last, delivery: { state: 'failed', reason } } } }
}

const goToAll = (panel: Panel) => toAll(panel)
const goToLead = (panel: Panel) => goTo(panel, LEAD)

for (const [page, go] of [
  ['All', goToAll],
  ['a coordinator’s page', goToLead],
] as const)
  for (const [how, failLater] of [
    ['refused on its own page', refusedOnItsOwnPage],
    ['not sent from another look', failedInAnotherLook],
  ] as const)
    test(`an open that failed on ${page} gives way to a later press ${how}`, async () => {
      const panel = await openedElsewhere(go)
      copyPlace.openError = 'no browser'
      panel.click(buttonOf(panel, ELSEWHERE, 'Open PR #31'))
      await panel.settle()
      panel.paint()
      later(60_000)
      await reread(panel)
      expect(textOn(panel).join(' ')).toContain(OPEN_FAILED)

      save(WORKER, await failLater(panel, 'the turn was cancelled'))
      await reread(panel)
      await go(panel)
      buttonOf(panel, ELSEWHERE, 'Reply')
      const text = textOn(panel).join(' ')
      expect(text).toContain('the turn was cancelled')
      expect(text).not.toContain(OPEN_FAILED)
    })

test('an open whose task Herdr never ran says so after a while, and its button opens again', async () => {
  const panel = await openedElsewhere(goToAll)
  const open = buttonOf(panel, ELSEWHERE, 'Open PR #31')
  const { spawn } = panel.cx
  panel.cx.spawn = () => ({ cancel() {}, is_done: () => false })
  openedByLook.length = 0
  panel.click(open)
  await panel.settle()
  panel.cx.spawn = spawn
  expect(textOn(panel).join(' ')).toContain('Opening PR #31…')

  await panel.settle()
  later(START_BY_MS)
  hostTasks().runWaiting(START_BY_MS)
  await panel.settle()
  panel.paint()
  later(SETTLED_MS)
  expect(textOn(panel).join(' ')).toContain('Could not open PR #31: Herdr was too busy')
  panel.click(buttonOf(panel, ELSEWHERE, 'Open PR #31'))
  await panel.settle()
  expect(openedByLook).toEqual([PR_PAGE])
})

test('a task that Undo brings back on All has its steps before its session answers', async () => {
  const panel = await openedOn(WORKER)
  for (const a of [HERE, LEAD, SAME_ID]) save(a, emptySession())
  save(WORKER, withSteps('d16'))
  await reread(panel)
  toAll(panel)
  const row = scopedRow(WORKER, 'd16')
  const before = pressesOn(panel, row)
  panel.click(buttonOf(panel, row, 'Dismiss'))
  await panel.settle()
  save(WORKER, dismissedSession('d16', now(), withSteps('d16')))
  await reread(panel)
  panel.click(buttonOf(panel, row, 'Undo'))
  await panel.settle()
  paintUpdate(panel)

  expect(pressesDrawn(panel, row)).toEqual(before)
})
