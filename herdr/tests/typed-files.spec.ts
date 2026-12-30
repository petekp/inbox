import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'

import { PRESS_LIFETIME_MS, REMOTE_PRESS_EXPIRY_MS } from '../../core/domain/preconditions'
import { TYPED_SAVE_MS } from '../../core/view/typed-words'
import type { LastAction } from '../../types'
import { herdrIo } from '../src/io'
import { SessionStore } from '../src/session-store'
import {
  HERE,
  type Panel,
  buttonOf,
  fileOf,
  found,
  later,
  now,
  openedOn,
  pageRow,
  paintPage,
  pathOf,
  pressesSent,
  writtenPresses,
  reread,
  scopedRow,
  toAll,
} from './agents'
import { allOf, hostTasks, openPanel, sessionFiles, takenFiles, typeIn } from './gpui-stand-in'
import { calls, filesKept, folder, onFreshDisk, ran, readsEnded, textAt, until } from './typed-disk'

const ROW = 'd13'
const WORDS = 'Numbers only please'
const REFRESH_MS = 3_000

onFreshDisk()

const modeOf = async (path: string) => ((await stat(path)).mode & 0o777).toString(8)

async function startedApp(through = calls, store = new SessionStore(herdrIo(through).typedIo)) {
  const panel = await openedOn(HERE, () => openPanel(undefined, store))
  await readsEnded(panel.settle)
  return panel
}

async function saved(panel: Panel) {
  later(TYPED_SAVE_MS)
  panel.panel.scopes.typed?.sync(panel.cx as never)
  await panel.panel.scopes.typed?.close()
}

function typeIntoReply(panel: Panel, row: string, text: string) {
  panel.click(buttonOf(panel, row, 'Reply'))
  if (panel.panel.input === null) throw new Error('no reply is open')
  typeIn(panel.panel.input.state, text)
}

async function typeOn(panel: Panel, row: string, text: string) {
  typeIntoReply(panel, row, text)
  await saved(panel)
}

function aSecondPasses() {
  later(TYPED_SAVE_MS)
  hostTasks().runWaiting(TYPED_SAVE_MS)
}

const isInFile = async () => (await textAt(join(folder(), `${HERE.id}.json`)))?.includes(WORDS) === true

const onPage = (panel: Panel) => panel.panel.page.ui.drafts[ROW]?.text
const onAll = (panel: Panel) => panel.panel.scopes.all.drafts.get(scopedRow(HERE, ROW).replace('row ', ''))

test('words typed on a session page are there after Herdr restarts, and nothing is sent', async () => {
  await typeOn(await startedApp(), pageRow(ROW), WORDS)

  const panel = await startedApp()
  await saved(panel)
  expect(onPage(panel)).toBe(WORDS)
  panel.click(buttonOf(panel, pageRow(ROW), 'Reply'))
  expect(panel.panel.input?.state.value()).toBe(WORDS)
  expect(pressesSent()).toEqual([])
})

test('words typed a second ago are there after Herdr quits without closing its pane', async () => {
  typeIntoReply(await startedApp(), pageRow(ROW), WORDS)
  aSecondPasses()
  await until(isInFile)

  const panel = await startedApp()
  aSecondPasses()
  expect(onPage(panel)).toBe(WORDS)
})

for (const { place, row, open, words } of [
  { place: 'a session page', row: pageRow(ROW), open: () => undefined, words: onPage },
  { place: 'the All page', row: scopedRow(HERE, ROW), open: toAll, words: onAll },
])
  test(`words sent from ${place} as Herdr quits stay until the agent takes them, and do not come back after`, async () => {
    const first = await startedApp()
    open(first)
    typeIntoReply(first, row, WORDS)
    aSecondPasses()
    await until(isInFile)
    first.click(buttonOf(first, row, 'Send'))
    await until(() => pressesSent().length === 1)
    const { path, id } = pressWritten()

    const panel = await startedApp()
    aSecondPasses()
    open(panel)
    for (let reads = 0; reads < 3; reads += 1) {
      later(REFRESH_MS)
      hostTasks().runWaiting(REFRESH_MS)
      await reread(panel)
    }
    expect(words(panel)).toBe(WORDS)
    expect(
      allOf(panel.paint())
        .map(n => n.text)
        .join(' '),
    ).toContain('Not confirmed')
    panel.click(buttonOf(panel, row, 'Reply'))
    const input = panel.panel.input
    if (!input) throw new Error('the pending reply did not open')
    expect(input.state.value()).toBe(WORDS)
    const send = buttonOf(panel, row, 'Send')
    expect(send.isDisabled).toBe(true)
    panel.click(send)
    await panel.settle()
    expect(panel.panel.input?.state.value()).toBe(WORDS)
    const field = input.state as unknown as { submit(): void }
    field.submit()
    await panel.settle()
    expect(
      allOf(panel.paint())
        .map(n => n.text)
        .join(' '),
    ).toContain('Not confirmed')
    expect(pressesSent()).toHaveLength(1)
    panel.press('escape')

    await publishReply({ state: 'arrived' }, path, id)
    await until(() => {
      later(REFRESH_MS)
      hostTasks().runWaiting(REFRESH_MS)
      return words(panel) === undefined
    })
    await until(async () => (await filesKept()).length === 0)
    expect(pressesSent()).toHaveLength(1)
  })

for (const { save, writeTextFile } of [
  { save: 'fails', writeTextFile: () => Promise.reject(new Error('the disk is full')) },
  { save: 'never ends', writeTextFile: () => new Promise<null>(() => undefined) },
])
  test(`a reply goes out when the save before it ${save}`, async () => {
    const panel = await startedApp({ ...calls, writeTextFile })
    typeIntoReply(panel, pageRow(ROW), WORDS)
    aSecondPasses()
    panel.click(buttonOf(panel, pageRow(ROW), 'Send'))
    await until(() => (hostTasks().runWaiting(150), pressesSent().length === 1))
  })

test('words typed on the All page are there after Herdr restarts, and on the session page too', async () => {
  const first = await startedApp()
  toAll(first)
  await typeOn(first, scopedRow(HERE, ROW), WORDS)

  const panel = await startedApp()
  await saved(panel)
  expect(onPage(panel)).toBe(WORDS)
  toAll(panel)
  await saved(panel)
  expect(onAll(panel)).toBe(WORDS)
  expect(pressesSent()).toEqual([])
})

test('only this person can read the words, and no command carries them', async () => {
  await typeOn(await startedApp(), pageRow(ROW), WORDS)

  expect(await modeOf(folder())).toBe('700')
  expect(await modeOf(join(folder(), `${HERE.id}.json`))).toBe('600')
  expect(await textAt(join(folder(), `${HERE.id}.json`))).toContain(WORDS)
  expect(ran.filter(line => line.includes(WORDS))).toEqual([])
})

test('the file goes once the last words in it are emptied', async () => {
  const panel = await startedApp()
  await typeOn(panel, pageRow(ROW), WORDS)
  expect(await filesKept()).toEqual([`${HERE.id}.json`])

  if (panel.panel.input === null) throw new Error('no reply is open')
  typeIn(panel.panel.input.state, '')
  await saved(panel)
  expect(await filesKept()).toEqual([])
})

/** Publishes the session once its host took the reply of press file `path`, with its delivery. */
async function publishReply(delivery: LastAction['delivery'], path: string, id: string) {
  later(1_000)
  takenFiles.add(path)
  const envelope = JSON.parse(fileOf(HERE, now()))
  const reply = { kind: 'handoff', action: 'type', text: 'Reply', reply: WORDS, at: now(), delivery }
  const lastActions = { ...envelope.session.lastActions, [ROW]: reply }
  const session = { ...envelope.session, lastActions }
  sessionFiles.set(pathOf(HERE), JSON.stringify({ ...envelope, lastPress: { id, outcome: 'applied' }, session }))
}

function pressWritten() {
  const sent = writtenPresses().at(-1)
  if (!sent) throw new Error('No reply was written')
  expect(sent.file.press).toMatchObject({ action: 'type', id: ROW, text: WORDS })
  expect(sent.path.endsWith('/' + sent.file.id + '.json')).toBe(true)
  return { path: sent.path, id: sent.file.id }
}

async function sendOnPage(panel: Panel) {
  await typeOn(panel, pageRow(ROW), WORDS)
  panel.click(buttonOf(panel, pageRow(ROW), 'Send'))
  await until(() => pressesSent().length === 1)
  await panel.settle()
  panel.panel.scopes.typed?.sync(panel.cx as never)
  return pressWritten()
}

for (const retry of ['failure', 'expiry', 'edit'] as const)
  test(`Herdr allows another send on a recovered reply after ${retry}`, async () => {
    const { path, id } = await sendOnPage(await startedApp())
    const next = await startedApp()
    aSecondPasses()
    if (retry === 'failure') await publishReply({ state: 'failed', reason: 'closed' }, path, id)
    if (retry === 'expiry') {
      later(PRESS_LIFETIME_MS)
      sessionFiles.set(pathOf(HERE), fileOf(HERE, now()))
    }
    await reread(next)
    aSecondPasses()
    next.click(buttonOf(next, pageRow(ROW), 'Reply'))
    const input = next.panel.input
    if (!input) throw new Error('the saved reply did not open')
    expect(input.state.value()).toBe(WORDS)
    if (retry === 'edit') typeIn(input.state, 'Use percentages')
    const send = buttonOf(next, pageRow(ROW), 'Send')
    expect(send.isDisabled).toBe(false)
    next.click(send)
    await until(() => pressesSent().length === 2)
  })

test('All lets an unchanged reply through as soon as its original request expires, even across restarts', async () => {
  const row = scopedRow(HERE, ROW)
  const first = await startedApp()
  toAll(first)
  await typeOn(first, row, WORDS)
  first.click(buttonOf(first, row, 'Send'))
  await until(() => pressesSent().length === 1)
  const next = await startedApp()
  aSecondPasses()
  toAll(next)
  later(REMOTE_PRESS_EXPIRY_MS)
  sessionFiles.set(pathOf(HERE), fileOf(HERE, now()))
  await reread(next)
  aSecondPasses()
  next.click(buttonOf(next, row, 'Reply'))
  expect(next.panel.input?.state.value()).toBe(WORDS)
  next.click(buttonOf(next, row, 'Send'))
  await until(() => pressesSent().length === 2)
})

for (const retype of ['before', 'after'] as const)
  test(`retyping ${retype} a second restart keeps the draft apart from the request, and Send out as the row folds`, async () => {
    const { path, id } = await sendOnPage(await startedApp())
    const next = await startedApp()
    aSecondPasses()
    typeIntoReply(next, pageRow(ROW), 'Different words')
    aSecondPasses()
    const edit = (panel: Panel) => {
      const input = panel.panel.input
      if (!input) throw new Error('the saved reply did not open')
      typeIn(input.state, WORDS)
      aSecondPasses()
      const send = buttonOf(panel, pageRow(ROW), 'Send')
      expect(send.isDisabled).toBe(true)
      panel.click(send)
      expect(panel.panel.input?.state.value()).toBe(WORDS)
      expect(pressesSent()).toHaveLength(1)
    }
    if (retype === 'before') edit(next)
    await next.settle()
    next.press('escape')
    await saved(next)
    const again = await startedApp()
    aSecondPasses()
    again.click(buttonOf(again, pageRow(ROW), 'Reply'))
    expect(again.panel.input?.state.value()).toBe(retype === 'before' ? WORDS : 'Different words')
    if (retype === 'after') edit(again)
    await again.settle()
    expect(buttonOf(again, pageRow(ROW), 'Send').isDisabled).toBe(true)
    again.click(found(paintPage(again), `title text ${ROW}`))
    const folding = allOf(found(paintPage(again), pageRow(ROW)))
    expect(folding.filter(n => n.label === 'Send').map(n => n.isDisabled)).toEqual([true])
    await publishReply({ state: 'arrived' }, path, id)
    await reread(again)
    await saved(again)
    expect(onPage(again)).toBe(WORDS)
    again.click(buttonOf(again, pageRow(ROW), 'Reply'))
    expect(buttonOf(again, pageRow(ROW), 'Send').isDisabled).toBe(false)
  })

for (const outcome of ['refused', 'stale'] as const)
  test(`a ${outcome} press frees the recovered reply only for the matching request`, async () => {
    const { path, id } = await sendOnPage(await startedApp())
    const panel = await startedApp()
    aSecondPasses()
    panel.click(buttonOf(panel, pageRow(ROW), 'Reply'))
    const refused = async (pressId: string) => {
      later(1_000)
      const envelope = JSON.parse(fileOf(HERE, now()))
      const lastPress = { id: pressId, outcome, why: 'Not sent: the question changed.' }
      sessionFiles.set(pathOf(HERE), JSON.stringify({ ...envelope, lastPress }))
      await reread(panel)
      aSecondPasses()
    }
    if (outcome === 'refused') {
      const input = panel.panel.input
      if (!input) throw new Error('reply did not reopen')
      typeIn(input.state, 'Other words')
      typeIn(input.state, WORDS)
      await saved(panel)
    }
    await refused('unrelated')
    expect(buttonOf(panel, pageRow(ROW), 'Send').isDisabled).toBe(true)
    takenFiles.add(path)
    await refused(id)
    await saved(panel)
    const next = await startedApp()
    aSecondPasses()
    next.click(buttonOf(next, pageRow(ROW), 'Reply'))
    expect(next.panel.input?.state.value()).toBe(WORDS)
    expect(buttonOf(next, pageRow(ROW), 'Send').isDisabled).toBe(false)
    expect(panel.panel.input?.state.value()).toBe(WORDS)
    expect(buttonOf(panel, pageRow(ROW), 'Send').isDisabled).toBe(false)
    panel.click(buttonOf(panel, pageRow(ROW), 'Send'))
    await until(() => pressesSent().length === 2)
  })

test('a reply sent on a session page that then fails shows its words on the All page', async () => {
  const panel = await startedApp()
  const { path, id } = await sendOnPage(panel)
  toAll(panel)
  await publishReply({ state: 'failed', reason: 'closed' }, path, id)
  for (let reads = 0; reads < 2; reads += 1) {
    await reread(panel)
    panel.panel.scopes.typed?.sync(panel.cx as never)
  }

  expect(onAll(panel)).toBe(WORDS)
})

test('a reply that failed after its pane went without closing shows its words in another pane', async () => {
  const store = new SessionStore(herdrIo(calls).typedIo)
  const { path, id } = await sendOnPage(await startedApp(calls, store))
  const other = await startedApp(calls, store)
  await publishReply({ state: 'failed', reason: 'closed' }, path, id)
  for (let reads = 0; reads < 2; reads += 1) {
    await reread(other)
    later(20_000)
    other.panel.scopes.typed?.sync(other.cx as never)
  }

  expect(onPage(other)).toBe(WORDS)
})

test('words typed while a reply is on its way outlast its arrival and a restart', async () => {
  const panel = await startedApp()
  const { path, id } = await sendOnPage(panel)
  await saved(panel)

  const next = await startedApp()
  await saved(next)
  await typeOn(next, pageRow(ROW), 'And by region')
  await publishReply({ state: 'arrived' }, path, id)
  await reread(next)
  await saved(next)

  const last = await startedApp()
  await saved(last)
  expect(onPage(last)).toBe('And by region')
  expect(pressesSent()).toHaveLength(1)
})
