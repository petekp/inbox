import { expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import type { Precondition } from '../../core/domain/preconditions'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { CANCEL_NAMES_PRESS, REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { demoSession } from '../../core/view/demo'
import { HerdrProvider } from '../src/herdr-provider'
import { GIVE_UP_MS } from '../src/out'
import { placesOn } from '../src/place'
import { NO_WAIT } from './host-tasks'

const start = 1_700_000_000_000
const MACHINE = 'box-2'
const SESSION_ID = 's-remote'
const KEY = `herdr:${MACHINE}:${SESSION_ID}`

function remoteScope(remoteActions: readonly string[] = REMOTE_ACTIONS) {
  const clock = { now: start }
  const written: string[] = []
  const session = demoSession(start, 'Claude')
  const question = session.ledger.items.find(i => i.kind === 'question' && i.options.length > 0)
  if (!question) throw new Error('expected the demo session to hold a question with options')
  const file = JSON.stringify(
    herdrEnvelope(
      {
        host: 'claude-code',
        agent: 'Claude',
        sessionId: SESSION_ID,
        terminal: 't1',
        writtenAt: start,
        remoteActions,
      },
      session,
    ),
  )
  const io = {
    now: () => clock.now,
    random: () => 0.5,
    write: async (_path: string, text: string) => {
      written.push(text)
      return null
    },
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => (path.endsWith(`${SESSION_ID}.json`) ? file : null),
    writeTextFile: async () => null,
    exec: async (cmd: string, args: string[]) =>
      cmd === 'cksum'
        ? { code: 0, stdout: `111 100 ${args[0] ?? ''}`, stderr: '' }
        : { code: 0, stdout: '', stderr: '' },
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const provider = new HerdrProvider(placesOn(calls, io, () => io))
  provider.syncTerminals(
    [
      {
        address: `${MACHINE}/t1`,
        labels: { [SESSION_LABEL]: SESSION_ID, [HOME_LABEL]: '/app', 'inbox.title': 'remote' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
    start,
  )
  const entry = () => {
    const found = provider.entryOf(KEY)
    if (!found) throw new Error('expected the remote session in the scope')
    return found
  }
  const asks = () => {
    const session = provider.list(clock.now).summaries.find(s => s.sessionKey === KEY)
    if (!session) throw new Error('The pressed session disappeared from Group')
    return session.asks.map(a => a.id)
  }
  return { clock, provider, question, entry, asks, written }
}

test('a Group press its host never takes ends at its give-up time while the session file stays unchanged', async () => {
  const { clock, provider, question, entry } = remoteScope()
  await provider.refresh(NO_WAIT, false, start)

  const outcome = await provider.apply(
    KEY,
    { action: 'explain', id: question.id },
    { homeKey: entry().homeKey, preconditions: [], label: 'Explain', uiPressId: 1, now: start },
  )
  expect(outcome.is).toBe('taken')
  await provider.refresh(NO_WAIT, false, start)
  expect(entry().queue.outs).toHaveLength(1)

  clock.now = start + GIVE_UP_MS
  await provider.refresh(NO_WAIT, true, clock.now)
  expect(entry().queue.outs).toHaveLength(0)
  expect(entry().queue.lines[question.id]?.tone).toBe('error')
})

test('an answer pressed in Group leaves its row at the press, and the row returns when its host refuses it', async () => {
  const { clock, provider, question, entry, asks } = remoteScope()
  await provider.refresh(NO_WAIT, false, start)
  const before = asks()
  expect(before).toContain(question.id)

  let drawsAsked = 0
  const option = question.options[0] ?? ''
  const pressed = provider.apply(
    KEY,
    { action: 'answer', id: question.id, option },
    {
      homeKey: entry().homeKey,
      preconditions: [],
      label: option,
      uiPressId: 1,
      now: start,
      onSent: () => drawsAsked++,
    },
  )
  provider.summarizePressed()
  expect(asks()).toEqual(before.filter(id => id !== question.id))
  expect(drawsAsked).toBe(1)
  await pressed

  clock.now = start + GIVE_UP_MS
  await provider.refresh(NO_WAIT, true, clock.now)
  expect(entry().queue.outs).toHaveLength(0)
  expect(asks()).toContain(question.id)
})

test('a Cancel pressed in Group names the press it takes back only to a host that takes that check', async () => {
  for (const isTaken of [false, true]) {
    const { provider, question, entry, written } = remoteScope([
      ...REMOTE_ACTIONS,
      ...(isTaken ? [CANCEL_NAMES_PRESS] : []),
    ])
    await provider.refresh(NO_WAIT, false, start)
    const held: Precondition = { kind: 'held-press', row: question.id, at: start - 1000 }
    await provider.apply(
      KEY,
      { action: 'undo', id: question.id },
      { homeKey: entry().homeKey, preconditions: [held], label: 'Cancel', uiPressId: 1, now: start },
    )

    expect(written).toHaveLength(1)
    expect((JSON.parse(written[0] ?? '').when as Precondition[]).filter(c => c.kind === 'held-press')).toEqual(
      isTaken ? [held] : [],
    )
  }
})
