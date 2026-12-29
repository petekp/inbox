import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { recorded } from '../core/runtime/session-presses'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { notePrompt, startContext } from '../core/runtime/session-turns'
import { ledgerBlocks } from '../core/domain/ledger-prompt'
import { ledgerRead } from '../core/domain/closed-answers'
import { forkedFrom } from '../core/runtime/session-status'
import { emptySession } from '../core/view/session-files'
import { historyStep } from '../core/runtime/history-store'
import type { HistoryPlace } from '../core/runtime/history-store'
import { historyFileName, questionHistory } from '../core/domain/question-history'
import { NO_HOLDS } from '../core/view/timing'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { fakeHost } from './session-fake-host'
import type { SendOutcome } from '../core/runtime/session-presses'
import type { Session } from '../types'

const DEPLOY = { kind: 'question', ask: 'Deploy the billing service?', options: ['Yes', 'No'] }
const CACHE = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'In-memory'] }

async function answeredDeploy(isDeliveryHeldUntilRun = true, option = 'Yes') {
  let clock = 1_000_000
  const sent: string[] = []
  const whileSending: Session[] = []
  const outcomes: Promise<SendOutcome>[] = []
  const fake = fakeHost(async () => null).host
  const host = {
    ...fake,
    now: () => clock,
    isDeliveryHeldUntilRun,
    deliver: async (_s: unknown, text: string) => {
      sent.push(text)
      whileSending.push(await fake.read())
      return outcomes.shift() ?? { state: 'accepted' as const, queuedId: null }
    },
  }
  for (const question of [DEPLOY, CACHE])
    await host.update(s => recorded(CLAUDE_CODE, s, 'record', question, clock, TOOL_FIELDS, null).state)
  const id = (await host.read()).ledger.items[0]?.id
  if (!id) throw new Error('the deploy question was not recorded')
  await press(host, { action: 'answer', id, option }, false, NO_HOLDS)
  const call = async (tool: 'record' | 'close', input: Record<string, unknown>) => {
    const r = recorded(CLAUDE_CODE, await host.read(), tool, input, clock, TOOL_FIELDS, null)
    return r.result
  }
  const settle = async () => {
    clock += host.settleWindowMs
    await wakeAfterSettle(host)
  }
  const reply = async (text: string) => {
    clock += 1
    await press(host, { action: 'type', id, text }, false, NO_HOLDS)
  }
  const cancel = async () => {
    clock += 1
    await press(host, { action: 'undo', id }, false, NO_HOLDS)
  }
  const arrive = async (nth = 0) => {
    const message = sent[nth]
    if (!message) throw new Error('the answer was not sent')
    await host.update(s => notePrompt(CLAUDE_CODE, s, message, false, null).state)
  }

  const close = async (input: { answer: string } | { reason: string }) => {
    clock += 1
    await host.update(s => recorded(CLAUDE_CODE, s, 'close', { id, ...input }, clock, TOOL_FIELDS, null).state)
  }

  return { host, id, call, close, settle, arrive, reply, cancel, whileSending, outcomes }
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

type Deploy = Awaited<ReturnType<typeof answeredDeploy>>

async function namedAnswers({ host, call, id }: Deploy): Promise<string[]> {
  const s = await host.read()
  const place = { host: 'codex' as const, session: 's1', repo: null }
  const texts = [
    startContext(CLAUDE_CODE, s, 'compact') ?? '',
    startContext(CLAUDE_CODE, forkedFrom(emptySession(), s), 'compact') ?? '',
    notePrompt(CLAUDE_CODE, { ...s, told: { inbox: null, closed: [] } }, 'go on', false, null).notes.join('\n'),
    await call('record', DEPLOY),
    await call('record', { kind: 'question', id, context: 'Staging needs a build' }),
    await call('close', { id, reason: 'no longer needed' }),
    ...questionHistory(null, s, place, 2_000_000).questions.map(q => `answered it (${q.answer})`),
  ]

  return texts.flatMap(text => {
    const named = /Deploy the billing service\?"? → (.+)|answered it \((.+?)\)/.exec(text)
    return named ? [named[1] ?? named[2] ?? ''] : []
  })
}

const everywhere = (answer: string) => Array.from({ length: 7 }, () => answer)

const decided = async ({ host }: Deploy) => ledgerBlocks(ledgerRead(await host.read())).at(-1)

describe('a reply that changes an answer', () => {
  for (const [option, words] of [
    ['Yes', 'No'],
    ['No', 'Yes'],
    ['Yes', 'Wait for the freeze to end'],
  ] as const) {
    test(`${option}, then "${words}": names no answer until the reply arrives, then names the reply`, async () => {
      const deploy = await answeredDeploy(true, option)
      await deploy.settle()
      await deploy.arrive()
      expect(await namedAnswers(deploy)).toEqual(everywhere(option))
      await deploy.reply(words)
      expect(await namedAnswers(deploy)).toEqual([])
      expect(await decided(deploy)).not.toContain('Deploy the billing service?')
      await deploy.settle()
      expect(await namedAnswers(deploy)).toEqual([])
      await deploy.arrive(1)
      expect(await namedAnswers(deploy)).toEqual(everywhere(words))
      expect(await decided(deploy)).toContain(`Deploy the billing service? → ${words}`)
    })
  }

  test('a cancelled reply names the earlier answer again only once that answer has arrived', async () => {
    const deploy = await answeredDeploy()
    await deploy.settle()
    await deploy.reply('No')
    await deploy.cancel()
    expect(await namedAnswers(deploy)).toEqual([])
    await deploy.reply('No')
    await deploy.arrive()
    expect(await namedAnswers(deploy)).toEqual([])
    await deploy.cancel()
    expect(await namedAnswers(deploy)).toEqual(everywhere('Yes'))
  })

  test('cancelling a third reply keeps the second one in force', async () => {
    const deploy = await answeredDeploy()
    await deploy.settle()
    await deploy.arrive()
    await deploy.reply('No')
    await deploy.settle()
    await deploy.reply('Maybe later')
    await deploy.cancel()
    expect(await namedAnswers(deploy)).toEqual([])
    await deploy.arrive(1)
    expect(await namedAnswers(deploy)).toEqual(everywhere('No'))
  })

  test('a reply that failed or was not confirmed leaves the row with no named answer', async () => {
    for (const state of ['failed', 'unconfirmed'] as const) {
      const deploy = await answeredDeploy()
      await deploy.settle()
      await deploy.arrive()
      await deploy.reply('No')
      await deploy.host.update(s => {
        const last = s.lastActions[deploy.id]
        if (!last) throw new Error('the reply was not recorded')
        const delivery = state === 'failed' ? { state, reason: 'gone' } : { state, message: 'No' }
        return { ...s, lastActions: { ...s.lastActions, [deploy.id]: { ...last, delivery } } }
      })
      expect(await namedAnswers(deploy)).toEqual([])
      expect(await deploy.call('record', DEPLOY)).not.toContain('reaches you')
    }
  })

  test('a question closed with an earlier reply while a newer one was on its way names only the newer one', async () => {
    const deploy = await answeredDeploy()
    await deploy.cancel()
    await deploy.reply('Yes')
    await deploy.settle()
    await deploy.arrive()
    await deploy.reply('No')
    await deploy.settle()
    await deploy.host.update(
      s => recorded(CLAUDE_CODE, s, 'close', { id: deploy.id, answer: 'Yes' }, 2_000_000, TOOL_FIELDS, null).state,
    )
    expect(await namedAnswers(deploy)).toEqual([])
    await deploy.arrive(1)
    expect(await namedAnswers(deploy)).toEqual(everywhere('No'))
  })
})

describe('an answer the person gave in chat after an earlier reply', () => {
  test('is the one named once the agent closes the question with it, after that reply arrived on a closed row', async () => {
    const deploy = await answeredDeploy()
    await deploy.cancel()
    await deploy.reply('Yes')
    await deploy.settle()
    await deploy.close({ reason: 'overtaken by the freeze' })
    await deploy.arrive()
    expect([...new Set(await namedAnswers(deploy))]).toEqual(['Yes'])
    await deploy.close({ answer: 'No' })
    expect(await namedAnswers(deploy)).toEqual(everywhere('No'))
  })

  test('is the one named after the person cancels a reply that was held as the agent closed the question', async () => {
    const deploy = await answeredDeploy()
    await deploy.cancel()
    await deploy.reply('Yes')
    await deploy.settle()
    await deploy.arrive()
    await deploy.reply('Hmm, wait')
    await deploy.close({ answer: 'No' })
    expect(await namedAnswers(deploy)).toEqual([])
    await deploy.cancel()
    expect(await namedAnswers(deploy)).toEqual(everywhere('No'))
  })
})

describe('an answer refused while a later reply is held', () => {
  const REFUSED: SendOutcome = { state: 'rejected', reason: 'gone' }
  const isOpen = async ({ host, id }: Deploy) => (await host.read()).ledger.items.some(i => i.id === id)

  const refusedBehindReply = async () => {
    const deploy = await answeredDeploy()
    let refuse = () => {}
    deploy.outcomes.push(new Promise(resolve => (refuse = () => resolve(REFUSED))))
    const sending = deploy.settle()
    while (deploy.whileSending.length === 0) await Promise.resolve()
    await deploy.reply('No')
    refuse()
    await sending
    return deploy
  }

  test('opens its question at once, and Cancel puts the refused answer back', async () => {
    const deploy = await refusedBehindReply()
    expect(await isOpen(deploy)).toBe(true)
    await deploy.cancel()
    expect(await isOpen(deploy)).toBe(true)
    const { lastActions } = await deploy.host.read()
    expect(lastActions[deploy.id]).toMatchObject({ text: 'Yes', delivery: { state: 'failed', reason: 'gone' } })
  })

  test('leaves its question open when the later reply is refused too', async () => {
    const deploy = await refusedBehindReply()
    deploy.outcomes.push(Promise.resolve(REFUSED))
    await deploy.settle()
    expect(await isOpen(deploy)).toBe(true)
  })

  test('does not open a question the agent closed since, when the person cancels a reply to it', async () => {
    const deploy = await answeredDeploy()
    deploy.outcomes.push(Promise.resolve(REFUSED))
    await deploy.settle()
    await deploy.close({ reason: 'overtaken by the freeze' })
    await deploy.reply('Hmm, wait')
    await deploy.cancel()
    expect(await isOpen(deploy)).toBe(false)
  })
})

test('a record of a closed question whose last reply was refused says that it did not arrive, not that it was answered', async () => {
  const deploy = await answeredDeploy()
  await deploy.settle()
  await deploy.arrive()
  deploy.outcomes.push(Promise.resolve({ state: 'rejected', reason: 'gone' }))
  await deploy.reply('No')
  await deploy.settle()
  const result = await deploy.call('record', DEPLOY)
  expect(result).toContain('did not reach you')
  expect(result).not.toContain('answered')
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
      read: async path => files[path] ?? null,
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
      const record = await historyStep(place, 's1', before, after, 2_000_000)
      await record?.(after)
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
