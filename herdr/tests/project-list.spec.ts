import { beforeEach, expect, test } from 'bun:test'

import { DOT } from '../../core/view/rows'
import { FOLD_QUIET_MS, PRESS_GUARD_MS } from '../../core/view/timing'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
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
  pressesSent,
  reread,
  scopedRow,
  sentOnlyTo,
  startedAfresh,
  terminalOf,
  toAll,
  toTab,
} from './agents'
import { AGENT } from './fixtures'
import { allOf, copyPlace, hostTasks, openPanel, sessionFiles, setExtraTerminals, typeIn } from './gpui-stand-in'
import {
  ALL_EMPTY,
  HERE_EMPTY,
  MINUTE,
  labelled,
  onEmptyPage,
  openRow,
  rowOn,
  save,
  settled,
  shown,
  textOf,
  titleOf,
} from './project-pages'

beforeEach(startedAfresh)

const rowsIn = (panel: Parameters<typeof shown>[0]) =>
  shown(panel).filter((s): s is string => typeof s === 'string' && s.startsWith('row '))

test('an empty Asks tab lists only the projects that need the person, and a question there opens in place and is answered there', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11', 'd12'] }]])
  const [first, second] = [scopedRow(WORKER, 'd11'), scopedRow(WORKER, 'd12')]
  const ownName = titleOf(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, first])
  expect(rowOn(panel, first).isSelected).toBe(false)

  panel.click(buttonOf(panel, first, 'Flick'))
  expect(titleOf(panel)).toBe(ownName)
  expect(shown(panel)).toEqual([HERE_EMPTY, first])
  expect(rowOn(panel, first).settled?.label).toBe('↳ Sending: Flick')
  await panel.settle()
  sentOnlyTo(WORKER, 'd11')

  save(WORKER, { asks: ['d12'] })
  await reread(panel)
  settled(panel)
  later(10_000)
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, second])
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
  expect(shown(panel)).toEqual([HERE_EMPTY, next])
})

test('a project whose question was settled elsewhere leaves with the other projects once the page has a question of its own', async () => {
  const panel = await onEmptyPage([
    [WORKER, { asks: ['d11'] }],
    [LEAD, { asks: ['d12'] }],
  ])
  buttonOf(panel, scopedRow(WORKER, 'd11'), 'Flick')
  panel.press('t')
  panel.paint()
  save(WORKER)
  save(HERE, { asks: ['d12'] })
  await reread(panel)
  expect(textOf(panel.paint())).not.toContain('row ' + scopedRow(LEAD, 'd12'))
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
  expect(shown(panel)).toEqual([HERE_EMPTY, `row ${row.id}`])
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
  expect(onAsks.blocks).toEqual([scopedRow(WORKER, 'd11')])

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

test('the keys move from one project to the next, and opening one closes the other', async () => {
  const panel = await onEmptyPage([
    [WORKER, { asks: ['d11'] }],
    [LEAD, { asks: ['d12'] }],
  ])
  const [first, second] = [rowsIn(panel)[0], rowsIn(panel)[1]]
  if (!first || !second) throw new Error('two projects are not listed')
  panel.press('j')
  settled(panel)
  expect(rowOn(panel, first).isSelected).toBe(true)
  panel.press('j')
  settled(panel)
  expect(rowOn(panel, first).isSelected).toBe(false)
  expect(rowOn(panel, second).isSelected).toBe(true)
})

test('a closed project shows its icon and its question, and names itself only to a screen reader until it opens', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  const { title, icon } = rowOn(panel, row)
  const isLabelled = () => allOf(panel.paint()).some(n => n.label === `t7, asks: ${title}`)
  const namesProject = () => rowOn(panel, row).body.some(line => line.from?.lead === 't7')
  expect(icon).toMatchObject({ name: 't7', letter: 'T', picture: null })
  expect(isLabelled()).toBe(true)
  expect(namesProject()).toBe(false)

  openRow(panel, row)
  expect(isLabelled()).toBe(false)
  expect(namesProject()).toBe(true)
  expect(
    rowOn(panel, row)
      .body[0]?.text.split(DOT)
      .filter(part => part === 't7'),
  ).toHaveLength(1)
  openRow(panel, row)
  expect(namesProject()).toBe(false)
})

test('a question that arrives in another project goes under the others until the pane comes back in sight', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const [row, arrived] = [scopedRow(WORKER, 'd11'), scopedRow(SAME_ID, 'd12')]
  save(SAME_ID, { asks: ['d12'], at: now() - 60 * MINUTE })
  await reread(panel)
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, row, arrived])

  await changedWhileHidden(panel, () => save(WORKER))
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, arrived])
})

test('a question settled elsewhere keeps its line while the person uses the list, and with none left only the message shows', async () => {
  const panel = await onEmptyPage([
    [WORKER, { asks: ['d11'] }],
    [LEAD, { asks: ['d12'] }],
  ])
  const before = shown(panel)
  const { title } = rowOn(panel, scopedRow(WORKER, 'd11'))
  save(WORKER)
  panel.press('j')
  await reread(panel)
  panel.paint()
  expect(shown(panel)).toEqual(before)
  expect(rowOn(panel, scopedRow(WORKER, 'd11'))).toMatchObject({ title, isSelectable: false })
  later(FOLD_QUIET_MS)
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, scopedRow(LEAD, 'd12')])

  save(LEAD)
  await reread(panel)
  settled(panel)
  expect(shown(panel)).toEqual([ALL_EMPTY])
})

test('the list is sorted again as the first reads end, and holds still after 3 seconds also while one never does', async () => {
  const panel = await openPanel()
  const { scopes, steps } = panel.panel
  copyPlace.isReadHeld = true
  for (const a of [HERE, LEAD, WORKER]) save(a)
  setExtraTerminals([LEAD, SAME_ID, WORKER].map(a => terminalOf(a)))
  await goTo(panel, HERE)
  toTab(panel, 'needsYou')
  const saveAndRead = async (a: typeof HERE, id: string) => {
    save(a, { asks: [id] })
    scopes.provider.read(keyOf(a), true, steps.contextOf(panel.cx as never), cx => panel.panel.readHooks(cx))
    await panel.settle()
    settled(panel)
    return shown(panel).slice(1)
  }
  settled(panel)
  expect(scopes.provider.list(now()).unread).toEqual([keyOf(SAME_ID)])
  expect(shown(panel)).toEqual([ALL_EMPTY])
  expect(await saveAndRead(LEAD, 'd11')).toEqual([scopedRow(LEAD, 'd11')])

  later(3_000)
  settled(panel)
  expect(await saveAndRead(WORKER, 'd12')).toEqual([scopedRow(LEAD, 'd11'), scopedRow(WORKER, 'd12')])
})

test('a pane out of sight keeps its list as it was, and shows what changed as it comes back', async () => {
  const panel = await onEmptyPage([])
  const { steps } = panel.panel
  const ids = panel.panel.blocks.map(b => b.id)
  const listOn = () => steps.page?.memory.on.runs?.rows.projects
  const list = listOn()
  expect(list).toBeDefined()
  await changedWhileHidden(panel, async () => {
    const page = steps.page
    save(WORKER, { asks: ['d11'] })
    await reread(panel)
    for (let second = 0; second < 10; second += 1) {
      later(1_000)
      hostTasks().runWaiting(3_000)
      hostTasks().runNext()
      expect(listOn() === list).toBe(true)
    }
    expect(steps.page === page).toBe(false)
    expect(steps.page?.memory.blocks.map(b => b.id)).toEqual(ids)
  })
  settled(panel)
  expect(shown(panel)).toEqual([HERE_EMPTY, scopedRow(WORKER, 'd11')])
})

test('Not now puts an open question away with an Undo and sends nothing, and its project then leaves the list', async () => {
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
  expect(shown(panel)).toEqual([ALL_EMPTY])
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
  expect(shown(other)).toEqual([ALL_EMPTY])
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
  const panel = await onEmptyPage([
    [WORKER, { asks: ['d11'] }],
    [LEAD, { asks: ['d12'] }],
  ])
  const [row, other] = [scopedRow(WORKER, 'd11'), scopedRow(LEAD, 'd12')]
  openRow(panel, row)
  panel.press('n')
  const putAwayInOther = new Map(copyPlace.shared)
  panel.press('u')
  later(20_000)
  settled(panel)
  openRow(panel, other)
  expect(shown(panel)).toContain(row)

  copyPlace.shared = putAwayInOther
  for (let draws = 0; draws < 10; draws++) panel.drawAsked()
  settled(panel)
  expect(shown(panel)).not.toContain(row)
})

test('a coordinator’s empty tab lists the project of a session it runs that waits at a prompt', async () => {
  const panel = await openedOn(LEAD)
  for (const a of [LEAD, HERE, SAME_ID]) save(a)
  save(WORKER, { permission: 'npm test' })
  await reread(panel)
  toTab(panel, 'findings')
  settled(panel)
  expect(shown(panel).slice(0, 2)).toEqual([['Nothing spotted yet', null], ...rowsIn(panel).slice(0, 1)])
  expect(rowOn(panel, rowsIn(panel)[0] ?? '').title).toContain('npm test')
})

test('an answer on a coordinator’s empty tab leaves the next question of the session it runs closed', async () => {
  const panel = await openedOn(LEAD)
  for (const a of [LEAD, HERE, SAME_ID]) save(a)
  save(WORKER, { asks: ['d11', 'd12'] })
  await reread(panel)
  toTab(panel, 'findings')
  settled(panel)
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd11'), 'Flick'))
  await panel.settle()

  save(WORKER, { asks: ['d12'] })
  await reread(panel)
  later(10_000)
  settled(panel)
  expect(shown(panel)).toContain(scopedRow(WORKER, 'd12'))
  expect(rowOn(panel, scopedRow(WORKER, 'd12')).isSelected).toBe(false)
})

test('a list scrolled on one empty tab is scrolled the same on the next, and Status keeps its own place', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const scroll = () => {
    const list = found(panel.paint(), 'inbox-list')
    if (!list.scroll) throw new Error('the list tracks no scroll position')
    return list.scroll
  }
  scroll().y = 40
  for (const tab of ['findings', 'prs'] as const) {
    toTab(panel, tab)
    settled(panel)
    expect(scroll().y).toBe(40)
  }
  toTab(panel, 'overview')
  settled(panel)
  expect(scroll().y).toBe(0)
})
