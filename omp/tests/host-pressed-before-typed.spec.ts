import { afterEach, beforeEach, expect, test } from 'bun:test'

import { NO_HOLDS } from '../../core/view/timing'
import { createInbox } from '../src/host'
import { call, deps, endAgent, endWorld, makeCtx, pi, prompt, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

const ANSWER = 'Re "Use Node or Python?": Node'

async function askedInbox() {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await endAgent('Plan written. Which runtime?')
  await settle()
  const id = state().ledger.items[0]?.id
  if (id === undefined) throw new Error('no question')
  const answer = () => inbox.press(makeCtx(), { action: 'answer', id, option: 'Node' }, NO_HOLDS)
  const endCancelWait = async () => {
    w.clock += 5000
    for (const timer of w.timers.splice(0)) timer.fn()
    await settle()
  }

  return { id, answer, endCancelWait }
}

test('an answer still waiting for Cancel goes beside the message typed after it', async () => {
  const { id, answer, endCancelWait } = await askedInbox()
  await answer()

  await call('input', { source: 'interactive', text: 'stop, use neither' })
  const typed = await prompt('stop, use neither')
  await endCancelWait()

  expect(typed?.message?.content).toContain(ANSWER)
  expect(w.sent).toEqual([])
  expect(state().lastActions[id]?.delivery?.state).toBe('arrived')
})

test('an answer pressed before a message typed during a run goes as its own message and says that a newer one may exist', async () => {
  const { answer, endCancelWait } = await askedInbox()
  await prompt('Write the README too')
  await call('agent_start', {})
  await answer()

  w.clock += 100
  await call('input', { source: 'interactive', text: 'stop, use neither' })
  await endCancelWait()

  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]?.text).toStartWith(`${ANSWER}\nThe user pressed this before the last message they typed.`)
})

test('a message typed during a run names the queued answer pressed before it, and one typed before the answer does not', async () => {
  const { answer, endCancelWait } = await askedInbox()
  await prompt('Write the README too')
  await call('agent_start', {})
  await call('input', { source: 'interactive', text: 'keep it short' })
  w.clock += 100
  await answer()
  await endCancelWait()
  w.clock += 100
  await call('input', { source: 'interactive', text: 'stop, use neither' })

  const first = await prompt('keep it short')
  const second = await prompt('stop, use neither')

  expect(w.sent.map(send => send.text)).toEqual([ANSWER])
  expect(JSON.stringify(first ?? null)).not.toContain('you may still get')
  expect(second?.message?.content).toContain('earlier answer to "Use Node or Python?": Node.')
})

test.each(['/model', '/compact keep the plan', '/inbox', '!ls', '$ 1 + 1', '.'])(
  '%s during a run says nothing about order',
  async command => {
    const { answer, endCancelWait } = await askedInbox()
    await prompt('Write the README too')
    await call('agent_start', {})
    await answer()

    w.clock += 100
    await call('input', { source: 'interactive', text: command })
    await endCancelWait()

    expect(w.sent.map(send => send.text)).toEqual([ANSWER])
  },
)

test.each(['/tmp is full, stop', '/model is wrong, stop'])('%s during a run counts as a typed message', async text => {
  const { answer, endCancelWait } = await askedInbox()
  await prompt('Write the README too')
  await call('agent_start', {})
  await answer()

  w.clock += 100
  await call('input', { source: 'interactive', text })
  await endCancelWait()

  expect(w.sent.map(send => send.text)).toEqual([expect.stringContaining('before the last message they typed')])
})

test('an answer pressed after a message typed during a run is never called older when omp reads that message', async () => {
  const { answer, endCancelWait } = await askedInbox()
  await prompt('Write the README too')
  await call('agent_start', {})
  await call('input', { source: 'interactive', text: 'use neither for now' })
  w.clock += 10_000
  await answer()

  const typed = await prompt('use neither for now')
  await endCancelWait()

  expect(JSON.stringify(typed ?? null)).not.toContain(ANSWER)
  expect(w.sent.map(send => send.text)).toEqual([ANSWER])
})

async function stoppedWithAnswer(typedAfterPress?: string) {
  const asked = await askedInbox()
  await prompt('Write the README too')
  await call('agent_start', {})
  await asked.answer()
  await asked.endCancelWait()
  w.clock += 100
  if (typedAfterPress) {
    await call('input', { source: 'interactive', text: typedAfterPress })
    await prompt(typedAfterPress)
  }
  w.editorText = ANSWER
  await endAgent('', { messages: [{ role: 'assistant', content: [], stopReason: 'aborted' }] })
  await settle()
  w.clock += 100
  const type = async (text: string) => {
    await call('input', { source: 'interactive', text })

    return (await prompt(text))?.message?.content
  }

  return { ...asked, type }
}

test('an answer that waits stays older than a message the agent read after it and before Escape', async () => {
  const { id, type } = await stoppedWithAnswer('stop, use neither')
  expect(state().lastActions[id]?.delivery).toMatchObject({ state: 'held', waitsForMessage: true })

  expect(await type('and now?')).toMatch(
    /": Node\nThe user pressed this before the last message they typed\..*\nThe prompt is newer/,
  )
})

test('an answer that waits goes beside the first message typed after omp opens the session again', async () => {
  const { type } = await stoppedWithAnswer()
  await call('session_shutdown', {})
  await call('session_start', {})
  await settle()

  expect(await type('use neither')).toContain(`${ANSWER}\nThe prompt is newer.`)
})
