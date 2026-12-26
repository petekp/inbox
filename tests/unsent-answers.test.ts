import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { recorded } from '../core/runtime/session-presses'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { notePrompt, startContext } from '../core/runtime/session-turns'
import { forkedFrom } from '../core/runtime/session-status'
import { emptySession } from '../core/view/session-files'
import { historyStep } from '../core/runtime/history-store'
import type { HistoryPlace } from '../core/runtime/history-store'
import { historyFileName, questionHistory } from '../core/domain/question-history'
import { NO_HOLDS } from '../core/view/timing'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { fakeHost } from './session-fake-host'
import type { Session } from '../types'

const DEPLOY = { kind: 'question', ask: 'Deploy the billing service?', options: ['Yes', 'No'] }
const CACHE = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'In-memory'] }

async function answeredDeploy(isDeliveryHeldUntilRun = true) {
  let clock = 1_000_000
  const sent: string[] = []
  const whileSending: Session[] = []
  const fake = fakeHost(async () => null).host
  const host = {
    ...fake,
    now: () => clock,
    isDeliveryHeldUntilRun,
    deliver: async (_s: unknown, text: string) => {
      sent.push(text)
      whileSending.push(await fake.read())
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  for (const question of [DEPLOY, CACHE])
    await host.update(s => recorded(CLAUDE_CODE, s, 'record', question, clock, TOOL_FIELDS, null).state)
  const id = (await host.read()).ledger.items[0]?.id
  if (!id) throw new Error('the deploy question was not recorded')
  await press(host, { action: 'answer', id, option: 'Yes' }, false, NO_HOLDS)
  const call = async (tool: 'record' | 'close', input: Record<string, unknown>) => {
    const r = recorded(CLAUDE_CODE, await host.read(), tool, input, clock, TOOL_FIELDS, null)
    return r.result
  }
  const settle = async () => {
    clock += host.settleWindowMs
    await wakeAfterSettle(host)
  }
  const arrive = async () => {
    const [message] = sent
    if (!message) throw new Error('the answer was not sent')
    await host.update(s => notePrompt(CLAUDE_CODE, s, message, false, null).state)
  }

  return { host, id, call, settle, arrive, whileSending }
}

describe('an answer the agent has not received yet', () => {
  test('a record or close of its question names no answer while it is held or queued, and names it once it arrives', async () => {
    const { id, call, settle, arrive } = await answeredDeploy()
    const calls = () =>
      Promise.all([
        call('record', { kind: 'question', id, context: 'Staging needs a build' }),
        call('record', DEPLOY),
        call('close', { id, reason: 'no longer needed' }),
      ])

    for (const result of await calls()) expect(result).not.toContain('Yes')
    await settle()
    for (const result of await calls()) expect(result).not.toContain('Yes')
    await arrive()
    for (const result of await calls()) expect(result).toContain('answered it (Yes)')
  })

  test('the context a session starts with after compacting leaves the answer out until it arrives', async () => {
    const { host, settle, arrive } = await answeredDeploy()
    const context = async () => startContext(CLAUDE_CODE, await host.read(), 'compact') ?? ''

    expect(await context()).toContain('Which cache should the API use?')
    expect(await context()).not.toContain('Deploy the billing service?')
    await settle()
    expect(await context()).not.toContain('Deploy the billing service?')
    await arrive()
    expect(await context()).toContain('"Deploy the billing service?" → Yes')
  })

  test('a fork made while the answer is held has the question open, and its context names no answer', async () => {
    const { host } = await answeredDeploy()
    const fork = forkedFrom(emptySession(), await host.read())

    expect(fork.ledger.items.map(i => i.ask)).toEqual([
      'Deploy the billing service?',
      'Which cache should the API use?',
    ])
    expect(startContext(CLAUDE_CODE, fork, 'compact') ?? '').not.toContain('→ Yes')
  })

  test('a fork made while a host that sends at once is still sending the answer has the question open', async () => {
    const { settle, whileSending } = await answeredDeploy(false)
    await settle()
    const [sending] = whileSending
    if (!sending) throw new Error('the answer was not sent')

    expect(forkedFrom(emptySession(), sending).ledger.items.map(i => i.ask)).toContain('Deploy the billing service?')
  })
})

function memoryPlace(): HistoryPlace & { files: Record<string, string> } {
  const files: Record<string, string> = {}
  return {
    files,
    folder: '/history',
    host: 'codex',
    keptSessions: async () => [],
    fs: {
      list: async folder =>
        Object.keys(files)
          .filter(p => p.startsWith(`${folder}/`))
          .map(p => ({ name: p.slice(folder.length + 1), mtimeMs: (files[p] ?? '').length })),
      read: async path => {
        const text = files[path]
        if (text === undefined) throw new Error('ENOENT')
        return text
      },
      write: async (path, text) => {
        files[path] = text
      },
    },
  }
}

describe('the shared question history', () => {
  const answers = (s: Session) =>
    questionHistory(null, s, { host: 'codex', session: 's1', repo: null }, 2_000_000).questions.map(q => q.answer)

  test('keeps an answer out while it is held or queued, and writes it once its message arrives', async () => {
    const { host, settle, arrive } = await answeredDeploy()
    const place = memoryPlace()
    const path = `${place.folder}/${historyFileName('codex', 's1')}`
    const saved = async (step: () => Promise<void>) => {
      const before = await host.read()
      await step()
      const after = await host.read()
      const history = await historyStep(place, 's1', before, after, 2_000_000)
      await history.record?.(history.session)
      return answers(after)
    }

    expect(answers(await host.read())).toEqual([])
    expect(await saved(settle)).toEqual([])
    expect(place.files[path] ?? '').not.toContain('Yes')
    expect(await saved(arrive)).toEqual(['Yes'])
    expect(place.files[path]).toContain('"answer":"Yes"')
  })

  test('on a host that sends at once, keeps an answer out while it is sent and queued, and drops one saved before', async () => {
    const { host, settle, whileSending } = await answeredDeploy(false)
    await settle()
    const [sending] = whileSending
    if (!sending) throw new Error('the answer was not sent')
    const queued = await host.read()
    const savedBefore = questionHistory(
      null,
      { ...sending, lastActions: {} },
      { host: 'codex', session: 's1', repo: null },
      2_000_000,
    )

    expect(answers(sending)).toEqual([])
    expect(answers(queued)).toEqual([])
    expect(savedBefore.questions.map(q => q.answer)).toEqual(['Yes'])
    const resaved = questionHistory(savedBefore, queued, { host: 'codex', session: 's1', repo: null }, 2_000_000)
    expect(resaved.questions).toEqual([])
  })
})
