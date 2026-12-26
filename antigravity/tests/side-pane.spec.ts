import { afterEach, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'

import { TAB_ADDRESS } from '../../core/view/mcp-tab'
import { CONV_A, CONV_B, CONV_META, makeDesktopServer, ROOT_META } from './desktop-world'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

const question = (ask: string) => ({
  kind: 'question',
  ask,
  context: 'The farewell text has a typo.',
  why: 'It is a small change.',
  options: ['Yes', 'No'],
  option_notes: ['Fix it.', 'Leave it.'],
  rec: 'Yes',
})
const finding = { kind: 'finding', finding_kind: 'issue', title: 'Farewell has a typo', detail: 'It reads "Godbye".' }
const byAgent = (id: string): Record<string, string> => ({ [ROOT_META]: id, [CONV_META]: id })

async function appWorld({ readsList }: { readsList: boolean }) {
  const read = { isOn: readsList }
  const opened: string[] = []
  let recordMeta: unknown
  const world = await makeDesktopServer(folders, {
    notify: ({ method }) => {
      if (method === 'notifications/tools/list_changed' && read.isOn) void readList()
    },
  })
  const readList = async () => {
    const listed = (await world.call('tools/list'))?.result as { tools: { name: string; _meta?: object }[] }
    recordMeta = listed.tools.find(t => t.name === 'record')?._meta
  }
  const record = async (id: string, args: object, meta = byAgent(id)) => {
    const answer = await world.tool('record', { ...args }, meta)
    if (recordMeta === undefined) return answer
    expect(recordMeta).toEqual({
      ui: { resourceUri: TAB_ADDRESS },
      'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'Inbox', hideFloatingComposer: true }] },
    })
    opened.push(meta[CONV_META] ?? '')

    return answer
  }
  const showPane = async (id: string) => {
    await world.tool('inbox_view', {}, { [CONV_META]: id })
    await world.fireDue()
  }

  return { ...world, read, opened, record, showPane, isMarked: () => recordMeta !== undefined }
}

test('the first question opens the pane once, and a finding never does', async () => {
  const app = await appWorld({ readsList: true })
  await app.record(CONV_A, finding)
  expect(app.opened).toEqual([])

  await app.record(CONV_A, question('Fix the typo?'))
  expect(app.opened).toEqual([CONV_A])
  app.advance(2_900)
  await app.fireDue()
  expect(app.isMarked()).toBe(true)
  app.advance(100)
  await app.fireDue()
  expect(app.isMarked()).toBe(false)

  await app.record(CONV_A, question('Add a test?'))
  expect(app.opened).toEqual([CONV_A])

  await app.record(CONV_B, question('Ship it?'))
  expect(app.opened).toEqual([CONV_A, CONV_B])
  await app.server.end()
})

test('a pane the person had open before stays as they left it', async () => {
  const app = await appWorld({ readsList: true })
  await app.showPane(CONV_B)
  await app.record(CONV_B, question('Ship it?'))
  expect(app.opened).toEqual([])
  await app.server.end()
})

test("another conversation's answer waits until the pane has opened, so it opens none of its own", async () => {
  const app = await appWorld({ readsList: true })
  await app.record(CONV_A, question('Fix the typo?'))
  const other = app.record(CONV_B, finding)
  const child = app.record(CONV_B, question('Ship it?'), { [ROOT_META]: CONV_B, [CONV_META]: 'child' })
  await new Promise(r => setTimeout(r, 100))
  expect(app.isMarked()).toBe(true)

  await app.showPane(CONV_A)
  await Promise.all([other, child])
  expect(app.opened).toEqual([CONV_A])
  await app.server.end()
})

test('an app that does not read the list again still gets its answer, and the next question tries again', async () => {
  const app = await appWorld({ readsList: false })
  const answer = app.record(CONV_A, question('Fix the typo?'))
  await new Promise(r => setTimeout(r, 100))
  app.advance(1_000)
  await app.fireDue()
  expect(await answer).toMatchObject({ result: { content: [{ type: 'text' }] } })

  app.read.isOn = true
  await app.record(CONV_A, question('Add a test?'))
  expect(app.opened).toEqual([CONV_A])
  await app.server.end()
})
