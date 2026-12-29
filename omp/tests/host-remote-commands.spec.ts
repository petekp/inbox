import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { rowVersion } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import { NO_HOLDS } from '../../core/view/timing'
import { createInbox } from '../src/host'
import {
  call,
  deps,
  endAgent,
  endWorld,
  makeCtx,
  pi,
  prompt,
  record,
  settle,
  startWorld,
  state,
  w,
} from './host-harness'

setDefaultTimeout(60_000)
beforeEach(startWorld)
afterEach(endWorld)

const readJson = (path: string) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null)

async function withHerdrApp() {
  const appHome = join(w.dir, 'herdr-app')
  const target = { kind: 'terminal', terminal: 't1', appHome, hc: ['hc'], herdrApp: ['herdr-app'] } as const
  const inbox = createInbox(pi(), { ...deps(), herdrTarget: target })
  await call('session_start', { type: 'session_start' })
  await prompt('Add a greeting CLI')
  await record({ kind: 'task', ask: 'Write the notes' })
  await endAgent('Plan written. Which runtime?')
  await settle()

  const rowId = (kind: 'question' | 'task') =>
    state().ledger.items.find((i: { kind: string }) => i.kind === kind).id as string
  const issuedAt = w.clock
  const commandId = `${issuedAt.toString(36)}-${'c'.repeat(20)}`
  const command = () => readJson(join(w.dir, 'sessions/s1.commands.json'))?.commands[commandId]
  const receipt = () => readJson(join(appHome, 'inbox/sessions/s1.json'))?.receipts[commandId]
  const send = async (press: RowPress & { id: string }) => {
    const file = {
      format: 2,
      kind: 'command',
      id: commandId,
      session: 's1',
      issuedAt,
      expected: rowVersion(state(), press.id),
      press,
    } as const
    await inbox.herdrFile(makeCtx(), file)
    await settle()
    w.clock += 5000
    const timer = w.timers.at(-1)
    if (!timer) throw new Error('the press set no timer to send its message')
    timer.fn()
    await settle()
  }
  const abortBeforeRead = async ({ thenType = '' } = {}) => {
    const [sent] = w.sent
    if (!sent) throw new Error('the command sent no message')
    expect(sent.options).toEqual({ deliverAs: 'followUp' })
    w.editorText = sent.text
    await prompt('Go on')
    const ending = endAgent('', { messages: [{ role: 'assistant', content: [], stopReason: 'aborted' }] })
    w.editorText += thenType
    await ending
    await settle()
  }
  const view = async () => (await inbox.screen(makeCtx())).view

  return { inbox, rowId, send, abortBeforeRead, command, receipt, view }
}

const NOT_SENT = { state: 'failed', delivered: false, pendingDelivery: false }
const REASON = 'the run stopped before the agent read it'

test('a remote answer that Escape withdraws waits in its command log and receipt for the next typed message', async () => {
  const herdr = await withHerdrApp()
  const id = herdr.rowId('question')
  await herdr.send({ action: 'answer', id, option: 'Node' })
  await herdr.abortBeforeRead()

  const waiting = { state: 'applied', delivered: false, pendingDelivery: true, deliveryId: null }
  expect(herdr.command()).toMatchObject(waiting)
  expect(herdr.receipt()).toMatchObject({ state: 'applied', delivered: false, pendingDelivery: true })
  expect((await herdr.view()).lastActions[id]?.delivery).toMatchObject({ state: 'held', waitsForMessage: true })

  await call('input', { type: 'input', text: 'go on', source: 'interactive' })
  await prompt('go on')
  await settle()
  expect(herdr.command()).toMatchObject({ state: 'applied', delivered: true, pendingDelivery: false })
})

test('a withdrawn remote answer reads not sent when the person types before the run’s end is saved, and their editor text stays', async () => {
  const herdr = await withHerdrApp()
  const id = herdr.rowId('question')
  await herdr.send({ action: 'answer', id, option: 'Node' })
  await herdr.abortBeforeRead({ thenType: ' and tests' })

  expect(herdr.command()).toMatchObject({ ...NOT_SENT, error: REASON })
  expect((await herdr.view()).lastActions[id]?.delivery).toMatchObject({ state: 'failed', reason: REASON })
  expect(w.editorText).toBe('Re "Use Node or Python?": Node and tests')
})

test('a remote Done whose message Escape withdraws reads failed in its command log and receipt, and reopens its task as Not sent', async () => {
  const herdr = await withHerdrApp()
  const id = herdr.rowId('task')
  await herdr.send({ action: 'done', id })
  await herdr.abortBeforeRead()

  expect(herdr.command()).toMatchObject({ ...NOT_SENT, error: REASON })
  expect(herdr.receipt()).toMatchObject(NOT_SENT)
  const view = await herdr.view()
  expect(view.needsYou.tasks.map(r => r.id)).toContain(id)
  expect(view.lastActions[id]?.delivery).toMatchObject({ state: 'failed', reason: REASON })
})

test('a remote reply withdrawn after Explain retains the text and records the failed delivery', async () => {
  const scene = await withHerdrApp()
  const id = scene.rowId('question')
  await scene.send({ action: 'type', id, text: 'Keep my reply' })
  const first = w.sent[0]
  if (!first) throw new Error('reply was not queued')
  await scene.inbox.press(makeCtx(), { action: 'explain', id }, NO_HOLDS)
  await scene.abortBeforeRead()
  expect(w.editorText).toBe(first.text)
  expect(scene.command()).toMatchObject({ ...NOT_SENT, error: REASON })
  expect(scene.receipt()).toMatchObject(NOT_SENT)
})
