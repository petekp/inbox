import { afterEach, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'

import { TAB_ADDRESS } from '../../core/view/mcp-tab'
import { approval, CALL_MCP_TOOL } from '../src/hooks-registration'
import { HERDR_TOOLS } from '../src/server-tools'
import { agyStore } from '../src/state'
import { INBOX_SERVER } from '../src/texts'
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
const PANE = {
  ui: { resourceUri: TAB_ADDRESS },
  'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'Inbox', hideFloatingComposer: true }] },
}
const byAgent = (id: string): Record<string, string> => ({ [ROOT_META]: id, [CONV_META]: id })

async function appWorld({ readsList }: { readsList: boolean }) {
  const read = { isOn: readsList }
  const opened: string[] = []
  let metas: Record<string, unknown> = {}
  let reading = Promise.resolve()
  const world = await makeDesktopServer(folders, {
    notify: ({ method }) => {
      if (method === 'notifications/tools/list_changed' && read.isOn) reading = readList()
    },
  })
  const readList = async () => {
    const listed = (await world.call('tools/list'))?.result as { tools: { name: string; _meta?: object }[] }
    expect(listed.tools.map(t => t.name)).toEqual(expect.arrayContaining(['record', 'open_inbox']))
    metas = Object.fromEntries(listed.tools.map(t => [t.name, t._meta]))
  }
  const fireDue = async () => {
    await world.fireDue()
    await reading
  }
  const afterWait = async <T>(answer: Promise<T>): Promise<T> => {
    await Promise.race([answer, world.whenScheduled([1500, 5000])])
    await reading
    world.advance(500)
    await fireDue()

    return answer
  }
  const open = (id: string) => afterWait(world.tool('open_inbox', {}, byAgent(id)))
  const record = async (id: string, args: object, meta = byAgent(id)) => {
    const answer = await afterWait(world.tool('record', { ...args }, meta))
    if (metas.record === undefined) return answer
    expect(metas.record).toEqual(PANE)
    opened.push(meta[CONV_META] ?? '')

    return answer
  }
  const showPane = async (id: string) => {
    await world.tool('inbox_view', {}, { [CONV_META]: id })
    await fireDue()
  }

  return {
    ...world,
    fireDue,
    read,
    readList,
    opened,
    afterWait,
    open,
    record,
    showPane,
    isMarked: (tool = 'record') => metas[tool] !== undefined,
  }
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

  await app.showPane(CONV_A)
  await app.record(CONV_A, question('Add a test?'))
  expect(app.opened).toEqual([CONV_A])

  await app.record(CONV_B, question('Ship it?'))
  expect(app.opened).toEqual([CONV_A, CONV_B])
  await app.server.end()
})

test('a pane that never showed opens at the next question, and once closed it stays closed', async () => {
  const app = await appWorld({ readsList: true })
  await app.record(CONV_A, question('Fix the typo?'))
  for (const ms of [3_000, 1_500]) {
    app.advance(ms)
    await app.fireDue()
  }

  await app.showPane(CONV_B)
  await app.record(CONV_B, question('Ship it?'))
  await app.record(CONV_A, finding)
  expect(app.isMarked()).toBe(false)
  expect(app.opened).toEqual([CONV_A])

  await app.record(CONV_A, question('Add a test?'))
  expect(app.opened).toEqual([CONV_A, CONV_A])
  await app.showPane(CONV_A)
  expect(app.isMarked()).toBe(false)

  app.advance(60_000)
  await app.fireDue()
  await app.record(CONV_A, question('Rename the file?'))
  expect(app.opened).toEqual([CONV_A, CONV_A])
  await app.server.end()
})

test('the first question opens the pane also when Inbox already held it', async () => {
  const app = await appWorld({ readsList: true })
  await app.record(CONV_A, question('Fix the typo?'), { [ROOT_META]: CONV_A, [CONV_META]: 'child' })
  expect(app.opened).toEqual([])

  await app.record(CONV_A, finding)
  expect(app.opened).toEqual([])

  const refused = await app.record(CONV_A, { kind: 'question' })
  expect(JSON.stringify(refused?.result)).toContain('Not recorded')
  expect(app.opened).toEqual([])

  const answer = await app.record(CONV_A, question('Fix the typo?'))
  expect(JSON.stringify(answer?.result)).toContain('Already open')
  expect(app.opened).toEqual([CONV_A])
  await app.server.end()
})

test('questions in the background hold no other answer until it opens a pane', async () => {
  const app = await appWorld({ readsList: true })
  await app.showPane(CONV_B)
  await app.record(CONV_A, question('Fix the typo?'))
  let waited = 0
  const other = app.tool('record', finding, byAgent(CONV_B)).then(() => {
    expect(app.isMarked()).toBe(false)
    return waited
  })
  const asks = ['Add a test?', 'Rename the file?', 'Drop the flag?', 'Split the file?']
  await app.whenScheduled([5_000])
  while (waited < 5_000) {
    const ask = waited % 1_000 === 500 ? asks.shift() : undefined
    if (ask !== undefined) await app.tool('record', question(ask), byAgent(CONV_A))
    waited += 500
    app.advance(500)
    await app.fireDue()
  }
  expect(await other).toBeLessThan(5_000)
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
  await app.whenScheduled([5_000], 2)
  expect(app.isMarked()).toBe(true)

  let answered = 0
  for (const answer of [other, child]) void answer.then(() => (answered += 1))
  await app.showPane(CONV_A)
  expect(app.isMarked()).toBe(false)
  expect(answered).toBe(0)

  await app.afterWait(Promise.all([other, child]))
  expect(app.opened).toEqual([CONV_A])
  await app.server.end()
})

test('an app that does not read the list again still gets its answer, and the next question tries again', async () => {
  const app = await appWorld({ readsList: false })
  const answer = app.record(CONV_A, question('Fix the typo?'))
  await app.whenScheduled([1_500])
  app.advance(1_500)
  await app.fireDue()
  expect(await answer).toMatchObject({ result: { content: [{ type: 'text' }] } })

  app.read.isOn = true
  app.advance(4_500)
  await app.fireDue()
  await app.record(CONV_A, question('Add a test?'))
  expect(app.opened).toEqual([CONV_A])
  await app.server.end()
})

test('the open tool opens the pane in the app each time, without a prompt, and says when it could not', async () => {
  const app = await appWorld({ readsList: true })
  for (let i = 0; i < 2; i += 1) {
    const answer = await app.open(CONV_A)
    expect(app.isMarked('open_inbox')).toBe(true)
    expect(app.isMarked()).toBe(false)
    expect(answer?.result).toBeDefined()
    expect(answer?.result).not.toHaveProperty('isError')
    await app.showPane(CONV_A)
    expect(app.isMarked('open_inbox')).toBe(false)
  }

  app.read.isOn = false
  const unread = app.tool('open_inbox', {}, byAgent(CONV_A))
  await app.whenScheduled([1_500])
  app.advance(1_500)
  await app.fireDue()
  expect((await unread)?.result).toHaveProperty('isError', true)

  expect(HERDR_TOOLS.map(t => t.name)).not.toContain('open_inbox')
  const args = { ServerName: INBOX_SERVER, ToolName: 'open_inbox' }
  expect(approval({ toolCall: { name: CALL_MCP_TOOL, args } })).toEqual({ decision: 'auto_approve' })
  await app.server.end()
})

test('the open tool and the first question open one pane together, and neither says it failed', async () => {
  const app = await appWorld({ readsList: true })
  const first = app.tool('record', question('Fix the typo?'), byAgent(CONV_A))
  const opening = app.tool('open_inbox', {}, byAgent(CONV_A))
  await app.whenScheduled([1_500], 2)
  const [recorded, answer] = await app.afterWait(Promise.all([first, opening]))
  expect(recorded?.result).toBeDefined()
  expect(recorded?.result).not.toHaveProperty('isError')
  const saved = await agyStore.readState(app.dir, CONV_A)
  expect(saved.ledger.items.map(i => i.ask)).toEqual(['Fix the typo?'])
  expect(answer?.result).toBeDefined()
  expect(answer?.result).not.toHaveProperty('isError')
  expect(app.isMarked()).toBe(true)

  await app.showPane(CONV_A)
  expect([app.isMarked(), app.isMarked('open_inbox')]).toEqual([false, false])
  await app.server.end()
})

test("the open tool leaves another conversation's record call alone", async () => {
  const app = await appWorld({ readsList: true })
  await app.open(CONV_A)
  await app.record(CONV_B, finding)
  expect(app.opened).toEqual([])
  expect(app.isMarked('open_inbox')).toBe(true)
  await app.server.end()
})

test('a second open keeps its whole time, and its answer waits for the app through a poll of the pane', async () => {
  const app = await appWorld({ readsList: true })
  await app.open(CONV_A)
  app.advance(2_900)
  await app.open(CONV_A)
  app.advance(2_400)
  await app.fireDue()
  expect(app.isMarked('open_inbox')).toBe(true)
  app.advance(100)
  await app.fireDue()
  expect(app.isMarked('open_inbox')).toBe(false)

  app.read.isOn = false
  const answer = app.tool('open_inbox', {}, byAgent(CONV_A))
  await app.whenScheduled([1_500])
  await app.showPane(CONV_A)
  await app.readList()
  let isAnswered = false
  void answer.then(() => (isAnswered = true))
  await app.fireDue()
  expect(isAnswered).toBe(false)
  const opened = await app.afterWait(answer)
  expect(opened?.result).toBeDefined()
  expect(opened?.result).not.toHaveProperty('isError')
  expect(app.isMarked('open_inbox')).toBe(true)
  await app.server.end()
})

test("a subagent's open says that Inbox did not open", async () => {
  const app = await appWorld({ readsList: true })
  const answer = await app.tool('open_inbox', {}, { [ROOT_META]: CONV_A, [CONV_META]: 'child' })
  expect(answer?.result).toHaveProperty('isError', true)
  expect(app.isMarked('open_inbox')).toBe(false)
  await app.server.end()
})
