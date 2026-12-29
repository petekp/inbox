import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { PRESS_LIFETIME_MS, REMOTE_PRESS_EXPIRY_MS } from '../../core/domain/preconditions'
import { HOME_LABEL } from '../../core/remote/herdr-labels'
import { GIVE_UP_MS } from '../src/out'
import {
  AT_SHELL,
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  buttonOf,
  fileOf,
  folderOf,
  goTo,
  keyOf,
  later,
  now,
  openByName,
  openedOn,
  pageRow,
  pathOf,
  pressesSent,
  reread,
  scopedRow,
  sentOnlyTo,
  startedAfresh,
  terminalOf,
  toAll,
} from './agents'
import { allOf, focusTerminal, sessionFiles, setExtraTerminals, wokenTerminals } from './gpui-stand-in'
import { finishSlide } from './page-slides'

beforeEach(startedAfresh)

for (const to of [HERE, SAME_ID, WORKER]) {
  test(`a press on the page of the session on ${to.address} reaches that session only`, async () => {
    const panel = await openedOn(HERE)
    await goTo(panel, to)
    panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
    await panel.settle()
    sentOnlyTo(to, 'd13')
  })

  test(`a press on the row of the session on ${to.address} on the All page reaches that session only`, async () => {
    const panel = await openedOn(HERE)
    toAll(panel)
    panel.click(buttonOf(panel, scopedRow(to, 'd12'), 'Explain'))
    await panel.settle()
    sentOnlyTo(to, 'd12')
  })
}

for (const to of [SAME_ID, WORKER]) {
  test(`a press on the row of the session on ${to.address} on its supervisor's page reaches that session only`, async () => {
    const panel = await openedOn(LEAD)
    panel.click(buttonOf(panel, scopedRow(to, 'd13'), 'Explain'))
    await panel.settle()
    sentOnlyTo(to, 'd13')
  })
}

test('the same row pressed on two sessions with one id reaches both, each with its own press', async () => {
  const panel = await openedOn(HERE)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  await goTo(panel, SAME_ID)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  expect(pressesSent()).toEqual([HERE, SAME_ID].map(a => ({ folder: folderOf(a), row: 'd13' })))
  expect(wokenTerminals).toEqual([HERE.address, SAME_ID.address])
})

test('a button drawn before the pane went to another session still presses the session it was drawn for', async () => {
  const panel = await openedOn(HERE)
  const drawnBefore = buttonOf(panel, pageRow('d13'), 'Explain')
  await goTo(panel, SAME_ID)
  panel.click(drawnBefore)
  await panel.settle()
  sentOnlyTo(HERE, 'd13')
})

test('a reply typed for one session goes to it, after the pane went to another session with that id and came back', async () => {
  const panel = await openedOn(SAME_ID)
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  const typeInto = (text: string) => {
    const { input } = panel.panel
    if (input === null) throw new Error('no reply field is open')
    input.state.set_value(text)
    panel.run([{ type: 'edit-draft', id: 'd13', text }])
  }
  typeInto('Ship it')
  await goTo(panel, HERE)
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  expect(panel.panel.input?.state.value()).toBe('')
  await goTo(panel, SAME_ID)
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  expect(panel.panel.input?.state.value()).toBe('Ship it')
  panel.click(buttonOf(panel, pageRow('d13'), 'Send'))
  await panel.settle()
  sentOnlyTo(SAME_ID, 'd13')
})

const losses: Record<string, (panel: Panel) => Promise<void>> = {
  'whose agent ended': async panel => {
    setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID, AT_SHELL), terminalOf(WORKER)])
    panel.paint()
  },
  'whose terminal closed': async panel => {
    setExtraTerminals([terminalOf(LEAD), terminalOf(WORKER)])
    panel.paint()
  },
  "whose file can't be read": async panel => {
    sessionFiles.set(pathOf(SAME_ID), '{"format": 99}')
    await reread(panel)
  },
}

for (const [what, lose] of Object.entries(losses)) {
  test(`a press drawn for a session ${what} by then is sent to no session`, async () => {
    const panel = await openedOn(SAME_ID)
    const onPage = buttonOf(panel, pageRow('d13'), 'Explain')
    toAll(panel)
    const onAll = buttonOf(panel, scopedRow(SAME_ID, 'd12'), 'Explain')
    await lose(panel)
    panel.click(onAll)
    panel.click(onPage)
    await panel.settle()
    expect([pressesSent(), wokenTerminals]).toEqual([[], []])
  })
}

test('a page and the All page each hear only how their own press on a session ended', async () => {
  const panel = await openedOn(HERE)
  panel.click(buttonOf(panel, pageRow('d11'), 'Flick'))
  await panel.settle()
  const { queue } = panel.panel.page
  toAll(panel)
  panel.click(buttonOf(panel, scopedRow(HERE, 'd12'), 'Explain'))
  await panel.settle()
  expect(pressesSent().map(p => [p.folder, p.row])).toEqual(['d11', 'd12'].map(row => [folderOf(HERE), row]))
  expect(queue.outs.map(o => [o.sender, o.rowId])).toEqual([
    ['session', 'd11'],
    ['scoped', 'd12'],
  ])
})

test('the pane keeps a page it left while a press of its is out, and drops a closed one that holds nothing', async () => {
  const panel = await openedOn(HERE)
  await goTo(panel, WORKER)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  const pressed = panel.panel.page
  await goTo(panel, SAME_ID)
  await goTo(panel, HERE)
  const keptKeys = () => [...panel.panel.pages.kept.values()].map(p => p.key).sort()
  expect(keptKeys()).toEqual([HERE, SAME_ID, WORKER].map(keyOf).sort())
  setExtraTerminals([LEAD, WORKER].map(a => terminalOf(a)))
  await goTo(panel, HERE)
  await goTo(panel, LEAD)
  expect(keptKeys()).not.toContain(keyOf(SAME_ID))
  await goTo(panel, WORKER)
  expect(panel.panel.page).toBe(pressed)
})

for (const key of ['left', 'right']) {
  test(`a row's key pressed after ${key} on the All page, before the next draw, reaches the session of that row`, async () => {
    const panel = await openedOn(HERE)
    toAll(panel)
    buttonOf(panel, scopedRow(WORKER, 'd12'), 'Explain')
    const press = allOf(panel.paint()).find(n => n.keyDown !== null)?.keyDown
    press?.({ keystroke: key }, panel.cx)
    press?.({ keystroke: 'x' }, panel.cx)
    await panel.settle()
    sentOnlyTo(WORKER, 'd12')
  })
}

const OTHER_HOME = { ...SAME_ID, address: 'box-2/t6', home: '/other' }

async function openedOnTwoHomes(): Promise<Panel> {
  const panel = await openedOn(HERE)
  sessionFiles.set(pathOf(OTHER_HOME), fileOf(OTHER_HOME, now()))
  setExtraTerminals([OTHER_HOME, SAME_ID].map(a => terminalOf(a)))
  await goTo(panel, SAME_ID)
  return panel
}

test('the same row pressed on a session id under two app homes reaches each home once', async () => {
  const panel = await openedOnTwoHomes()
  for (const at of [SAME_ID, OTHER_HOME]) {
    await goTo(panel, at)
    panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
    await panel.settle()
  }
  expect(pressesSent()).toEqual([SAME_ID, OTHER_HOME].map(a => ({ folder: folderOf(a), row: 'd13' })))
})

test('a draft typed on a session shows only under the app home it was typed for', async () => {
  const panel = await openedOnTwoHomes()
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  panel.run([{ type: 'edit-draft', id: 'd13', text: 'Ship it' }])
  const drafts = () => panel.panel.page.ui.drafts.d13?.text
  await goTo(panel, OTHER_HOME)
  expect(drafts()).toBeUndefined()
  await goTo(panel, SAME_ID)
  expect(drafts()).toBe('Ship it')
})

for (const label of ['Explain', 'Reply']) {
  test(`All reports that ${label} could not reach a session whose app home changed`, async () => {
    const panel = await openedOnTwoHomes()
    toAll(panel)
    const button = buttonOf(panel, scopedRow(SAME_ID, 'd12'), label)
    setExtraTerminals([terminalOf(OTHER_HOME)])
    await goTo(panel, OTHER_HOME)
    panel.click(button)
    await panel.settle()
    expect([pressesSent(), wokenTerminals]).toEqual([[], []])
    expect(allOf(panel.paint()).map(n => n.text)).toContain('Not sent: this session is no longer open.')
  })
}

test('a draft typed on All shows only under the app home it was typed for', async () => {
  const panel = await openedOnTwoHomes()
  toAll(panel)
  panel.click(buttonOf(panel, scopedRow(SAME_ID, 'd12'), 'Reply'))
  const { list } = panel.panel.pages
  list?.editDraft(`scoped:${keyOf(SAME_ID)}/d12`, 'Ship it')
  panel.paint()
  expect(list?.drafts.size).toBe(1)
  setExtraTerminals([terminalOf(OTHER_HOME)])
  await goTo(panel, OTHER_HOME)
  expect([list?.drafts.size, list?.typing]).toEqual([0, null])
})

test('a button drawn for one app home presses no session once the pane reads its session under another', async () => {
  const panel = await openedOnTwoHomes()
  const drawnBefore = buttonOf(panel, pageRow('d13'), 'Explain')
  await goTo(panel, OTHER_HOME)
  panel.click(drawnBefore)
  await panel.settle()
  expect([pressesSent(), wokenTerminals]).toEqual([[], []])
})

for (const at of [HERE, SAME_ID]) {
  test(`a press on ${at.address} taken back while All covered its page can be pressed again at once`, async () => {
    const panel = await openedOn(at)
    const pressExplain = async () => {
      panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
      await panel.settle()
    }
    await pressExplain()
    const { queue } = panel.panel.page
    toAll(panel)
    finishSlide(panel)
    later(GIVE_UP_MS)
    await reread(panel)
    expect(queue.outs).toEqual([])
    openByName(panel, at)
    await panel.settle()
    await pressExplain()
    expect(pressesSent()).toEqual([1, 2].map(() => ({ folder: folderOf(at), row: 'd13' })))
  })
}

test('a reply taken back while All covered its page opens its field again on the way back', async () => {
  const panel = await openedOn(HERE)
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  panel.run([{ type: 'edit-draft', id: 'd13', text: 'Ship it' }])
  panel.click(buttonOf(panel, pageRow('d13'), 'Send'))
  await panel.settle()
  expect(panel.panel.page.ui.typing).toBeNull()
  toAll(panel)
  panel.paint()
  later(GIVE_UP_MS)
  await reread(panel)
  openByName(panel, HERE)
  await panel.settle()
  panel.paint()
  await panel.settle()
  expect([panel.panel.page.ui.typing, panel.panel.input?.state.value()]).toEqual(['d13', 'Ship it'])
})

async function closeFor(panel: Panel, ms: number) {
  setExtraTerminals([LEAD, SAME_ID].map(a => terminalOf(a)))
  await goTo(panel, HERE)
  later(ms)
  await goTo(panel, LEAD)
  await goTo(panel, HERE)
}

async function reopen(panel: Panel, at: Agent) {
  setExtraTerminals([LEAD, SAME_ID, at].map(a => terminalOf(a)))
  await goTo(panel, at)
}

test("a closed session's press is still out on its page while its host could apply it, and is let go after", async () => {
  const panel = await openedOn(WORKER)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  const { queue } = panel.panel.page
  await closeFor(panel, REMOTE_PRESS_EXPIRY_MS * 2)
  await reopen(panel, WORKER)
  expect(panel.panel.page.queue).toBe(queue)
  await reread(panel)
  expect(queue.lines.d13?.source.is).toBe('notSent')
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  expect(pressesSent()).toHaveLength(2)
  await closeFor(panel, PRESS_LIFETIME_MS)
  expect(panel.panel.pages.kept.has(keyOf(WORKER))).toBe(false)
  await reopen(panel, WORKER)
  expect(panel.panel.page.queue).not.toBe(queue)
})

test("a closed session's press from All is let go after the two minutes its host takes it", async () => {
  const panel = await openedOn(WORKER)
  const { queue } = panel.panel.page
  toAll(panel)
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd12'), 'Explain'))
  await panel.settle()
  expect(queue.holdsLivePress()).toBe(true)
  later(REMOTE_PRESS_EXPIRY_MS)
  expect(queue.holdsLivePress()).toBe(false)
})

test('why a press failed two pages away still shows after its session left the list for one draw', async () => {
  const panel = await openedOn(WORKER)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  await goTo(panel, HERE)
  await goTo(panel, LEAD)
  later(GIVE_UP_MS)
  await reread(panel)
  await closeFor(panel, 0)
  await reopen(panel, WORKER)
  expect(panel.panel.page.queue.lines.d13?.source.is).toBe('notSent')
})

const labelled = terminalOf(SAME_ID)
const unlabelled = { ...labelled, labels: { ...labelled.labels, [HOME_LABEL]: '' } }

for (const [change, before, after] of [
  ['appears', unlabelled, labelled],
  ['disappears', labelled, unlabelled],
] as const) {
  test(`a session keeps its draft and its press out when its app home label ${change}`, async () => {
    const panel = await openedOn(HERE)
    sessionFiles.set('box-2 home', SAME_ID.home)
    setExtraTerminals([])
    await goTo(panel, HERE)
    setExtraTerminals([before])
    await goTo(panel, SAME_ID)
    panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
    await panel.settle()
    panel.run([{ type: 'edit-draft', id: 'd11', text: 'Ship it' }])
    const { page } = panel.panel
    setExtraTerminals([after])
    await goTo(panel, SAME_ID)
    expect(panel.panel.page).toBe(page)
    expect([page.ui.drafts.d11?.text, page.queue.outs.length]).toEqual(['Ship it', 1])
    sentOnlyTo(SAME_ID, 'd13')
  })
}

test("a session's Copy result is still there when the pane comes back to its page", async () => {
  const panel = await openedOn(WORKER)
  const copy = { is: 'copy', id: WORKER.id, text: 'claude --resume', name: 'the command' } as const
  panel.panel.page.queue.copies.copy(copy, panel.cx)
  const copied = panel.panel.page.queue.copies.of(WORKER.id)
  expect(copied?.state).toBe('done')
  await goTo(panel, HERE)
  await goTo(panel, SAME_ID)
  await goTo(panel, WORKER)
  expect(panel.panel.page.queue.copies.of(WORKER.id)).toEqual(copied)
})

test('a session on a machine named local is not the one with its id on this computer', async () => {
  const panel = await openedOn(HERE)
  const other = { address: 'local/t1', id: HERE.id, on: 'local', home: '/lhome' }
  sessionFiles.set(pathOf(other), fileOf(other, now()))
  setExtraTerminals([terminalOf(other)])
  await goTo(panel, HERE)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  sentOnlyTo(HERE, 'd13')
})

test('a press reaches a session whose agent has not reported yet, while its old terminal at the shell keeps its label', async () => {
  const panel = await openedOn(HERE)
  const left = { ...WORKER, address: 't4' }
  setExtraTerminals([terminalOf(left, AT_SHELL), { ...terminalOf(WORKER), report: undefined }])
  await goTo(panel, WORKER)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  sentOnlyTo(WORKER, 'd13')
})

test('a read arriving before a new app home draws reaches its page, even when the old page has the same session id', async () => {
  const panel = await openedOnTwoHomes()
  const look = panel.panel
  const outgoing = look.page
  const before = outgoing.readSession?.envelope.writtenAt
  expect(before).toBeDefined()
  const cx = look.steps.contextOf(panel.cx as never)
  const at = now() + 500
  sessionFiles.set(pathOf(OTHER_HOME), fileOf(OTHER_HOME, at))
  focusTerminal(OTHER_HOME.address)
  look.track(cx)
  const incoming = look.shownNext.page
  expect(incoming.key).toBe(outgoing.key)
  expect(incoming.homeKey).not.toBe(outgoing.homeKey)
  await look.scopes.provider.refresh(panel.cx, true, at, look.readHooks(cx))
  await panel.settle()
  panel.paint()
  expect(look.page.readSession?.envelope.writtenAt).toBe(at)
  expect(before).not.toBe(at)
  expect(outgoing.readSession?.envelope.writtenAt).toBe(before)
})
