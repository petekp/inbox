import { beforeEach, expect, test } from 'bun:test'

import { TAB_KEPT_MS } from '../../core/view/timing'
import { LOOK_TICK_MS } from '../src/status-look'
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
  fileOf,
  goTo,
  later,
  nameOn,
  now,
  openedOn,
  pathOf,
  reread,
  scopedRow,
  startedAfresh,
  terminalOf,
  toAll,
  toTab,
} from './agents'
import {
  allOf,
  folderWatches,
  hostTasks,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  type Painted,
} from './gpui-stand-in'
import { finishSlide } from './page-slides'

beforeEach(startedAfresh)

const EVERY = [LEAD, HERE, SAME_ID, WORKER]

function save(a: Agent, isAsking: boolean) {
  const file = JSON.parse(fileOf(a, now()))
  const { ledger } = file.session
  const items = isAsking ? ledger.items.filter((i: { id: string }) => i.id === 'd11') : []
  const session = { ...file.session, ledger: { ...ledger, items, findings: [] } }
  sessionFiles.set(pathOf(a), JSON.stringify({ ...file, session }))
}

const saveAll = (asking: readonly Agent[]) => {
  for (const a of EVERY) save(a, asking.includes(a))
}

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')

function contentOn(root: Painted): string | null {
  const nodes = allOf(activePage(root))
  const title = nodes.find(n => n.id === 'page-title')
  if (title === undefined || textOf(title) !== LEAD.address) return null
  if (nodes.some(n => n.id === 'box goal heading')) return 'Status'
  if (nodes.some(n => n.id?.startsWith('row ') && n.id.endsWith('d11'))) return 'Asks'

  return nodes.some(n => n.id === 'tab overview') ? 'other rows' : 'no tab'
}

async function contentWhile(panel: Panel, go: () => unknown): Promise<string[]> {
  const drawn: string[] = []
  const stop = panel.onDraw(root => {
    const content = contentOn(root)
    if (content !== null) drawn.push(content)
  })
  await go()
  finishSlide(panel)
  panel.paint()
  stop()

  return drawn.filter((content, i) => content !== drawn[i - 1])
}

async function fromAll(asking: readonly Agent[]) {
  const panel = await openedOn(LEAD)
  saveAll(asking)
  await reread(panel)
  toTab(panel, 'overview')
  toAll(panel)
  later(TAB_KEPT_MS)
  return contentWhile(panel, () => panel.click(nameOn(panel.paint(), LEAD)))
}

async function fromSidebar(asking: readonly Agent[]) {
  const panel = await openedOn(LEAD)
  saveAll(asking)
  await reread(panel)
  toTab(panel, 'overview')
  await goTo(panel, HERE)
  later(TAB_KEPT_MS)
  return contentWhile(panel, () => goTo(panel, LEAD))
}

async function afterRestart(asking: readonly Agent[]) {
  const panel = await openPanel()
  saveAll(asking)
  setExtraTerminals([LEAD, SAME_ID, WORKER].map(a => terminalOf(a)))
  return contentWhile(panel, () => goTo(panel, LEAD))
}

const fileNameOf = (a: Agent) => pathOf(a).slice(`${a.on} `.length)

const lookAtTab = (panel: Panel) => panel.panel.checkTab(panel.panel.steps.contextOf(panel.cx as never))

async function afterHidden(asking: readonly Agent[], from: 'overview' | 'needsYou' = 'overview') {
  const panel = await openedOn(LEAD)
  saveAll(from === 'overview' ? [] : [WORKER])
  await reread(panel)
  toTab(panel, from)
  panel.paint()
  return contentWhile(panel, () =>
    changedWhileHidden(panel, async () => {
      saveAll(asking)
      for (const changed of folderWatches.splice(0)) changed([LEAD, WORKER].map(fileNameOf))
      await panel.settle()
      later(TAB_KEPT_MS)
      lookAtTab(panel)
      hostTasks().runWaiting(LOOK_TICK_MS)
      for (let step = 0; step < 50; step += 1) hostTasks().runNext()
    }),
  )
}

const WAYS = { 'the sidebar': fromSidebar, All: fromAll, 'a restart': afterRestart, 'a hidden pane': afterHidden }

for (const [way, open] of Object.entries(WAYS)) {
  test(`a session that runs others opens on Asks from ${way} when one of them has a question`, async () => {
    expect((await open([WORKER])).filter(content => content !== 'no tab')).toEqual(['Asks'])
  })

  test(`a session that runs others opens on Status from ${way} when nothing waits`, async () => {
    expect((await open([])).filter(content => content !== 'no tab')).toEqual(['Status'])
  })
}

test('a session that runs others is on Status at once in a pane hidden on Asks whose question was answered meanwhile', async () => {
  expect(await afterHidden([], 'needsYou')).toEqual(['Status'])
})

test('a page the person read without a change until just before the pane was hidden keeps its tab', async () => {
  const panel = await openedOn(LEAD)
  saveAll([WORKER])
  await reread(panel)
  toTab(panel, 'overview')
  panel.paint()
  for (let second = 0; second < 50; second += 1) {
    later(1_000)
    lookAtTab(panel)
  }
  expect(await contentWhile(panel, () => changedWhileHidden(panel, () => {}))).toEqual(['Status'])
})

test('a page whose session is read first by another pane waits until its own rows show the question', async () => {
  const other = await openPanel()
  const panel = await openPanel(undefined, other.panel.scopes.provider.store)
  saveAll([WORKER])
  const text = sessionFiles.get(pathOf(WORKER)) ?? ''
  let release = () => {}
  const heldText = new Promise<string>(resolve => {
    release = () => resolve(text)
  })
  sessionFiles.set(pathOf(WORKER), heldText as never)
  setExtraTerminals([LEAD, SAME_ID, WORKER].map(a => terminalOf(a)))
  const drawn = await contentWhile(panel, async () => {
    await goTo(panel, LEAD)
    sessionFiles.set(pathOf(WORKER), text)
    other.paint()
    await reread(other)
    panel.paint()
    release()
    await reread(panel)
  })
  expect(drawn).toEqual(['no tab', 'Asks'])
})

test('a page left less than a minute ago keeps its tab while a question waits', async () => {
  const panel = await openedOn(LEAD)
  saveAll([WORKER])
  await reread(panel)
  toTab(panel, 'overview')
  await goTo(panel, HERE)
  later(TAB_KEPT_MS - 1_000)
  expect(await contentWhile(panel, () => goTo(panel, LEAD))).toEqual(['Status'])
})

test('a question that arrives while Status is on screen moves nothing', async () => {
  const panel = await openedOn(LEAD)
  saveAll([])
  await reread(panel)
  toTab(panel, 'overview')
  later(TAB_KEPT_MS * 2)
  const seen = await contentWhile(panel, async () => {
    saveAll([LEAD, WORKER])
    await reread(panel)
  })
  expect(seen).toEqual(['Status'])
})

test('a reply open on a row of a session it runs stays open through a minute hidden while a question waits', async () => {
  const panel = await openedOn(LEAD)
  const { ledger } = JSON.parse(fileOf(WORKER, now())).session
  const [finding] = ledger.findings
  saveAll([LEAD])
  const worker = JSON.parse(sessionFiles.get(pathOf(WORKER)) ?? '')
  worker.session.ledger.findings = [finding]
  sessionFiles.set(pathOf(WORKER), JSON.stringify(worker))
  await reread(panel)
  toTab(panel, 'findings')
  panel.click(buttonOf(panel, scopedRow(WORKER, finding.id), 'Reply'))
  const { typing } = panel.panel.pages
  expect(typing).toContain(finding.id)
  await changedWhileHidden(panel, () => {
    later(TAB_KEPT_MS)
    lookAtTab(panel)
  })
  expect([panel.panel.page.ui.tab, panel.panel.pages.typing]).toEqual(['findings', typing])
})

const LATE_FILES: Record<string, (panel: Panel) => () => void> = {
  missing: () => {
    sessionFiles.delete(pathOf(LEAD))
    return () => {}
  },
  damaged: () => {
    sessionFiles.set(pathOf(LEAD), '{')
    return () => {}
  },
  slow: () => {
    let land = () => {}
    const held = new Promise<string>(resolve => {
      land = () => resolve(sessionFiles.get(pathOf(LEAD)) ?? '')
    })
    sessionFiles.set(pathOf(LEAD), held as never)
    return () => land()
  },
}

for (const [state, holdBack] of Object.entries(LATE_FILES)) {
  test(`a tab picked while the session's own file is ${state} stays once the file shows a question`, async () => {
    const panel = await openPanel()
    saveAll([])
    const land = holdBack(panel)
    setExtraTerminals([LEAD, SAME_ID, WORKER].map(a => terminalOf(a)))
    await goTo(panel, LEAD)
    panel.panel.pages.pick('overview', panel.panel.steps.contextOf(panel.cx as never))
    panel.paint()
    save(LEAD, true)
    land()
    await reread(panel)
    panel.paint()
    await panel.settle()
    panel.paint()
    expect([panel.panel.page.view !== null, panel.panel.page.ui.tab]).toEqual([true, 'overview'])
  })
}
