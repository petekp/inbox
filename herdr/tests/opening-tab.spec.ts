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
  changedWhileHidden,
  fileOf,
  goTo,
  later,
  nameOn,
  now,
  openedOn,
  pathOf,
  reread,
  startedAfresh,
  terminalOf,
  toAll,
  toTab,
} from './agents'
import { allOf, hostTasks, openPanel, sessionFiles, setExtraTerminals, type Painted } from './gpui-stand-in'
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

async function afterHidden(asking: readonly Agent[]) {
  const panel = await openedOn(LEAD)
  saveAll([])
  await reread(panel)
  toTab(panel, 'overview')
  panel.paint()
  return contentWhile(panel, () =>
    changedWhileHidden(panel, async () => {
      later(TAB_KEPT_MS)
      saveAll(asking)
      await reread(panel)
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
