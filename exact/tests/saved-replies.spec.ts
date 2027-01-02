import { expect, test } from 'bun:test'
import { loadSavedReplies } from '../client-recovery'
import { planReplies } from '../saved-reply-lines'
import type { Storage } from '../app.contract'
import { planConnection } from '../tools/connection-rules'
import { BASE, LIVE } from './connection-input'

const OUTAGE = {
  ...BASE,
  inboxFailed: true,
  inboxFailReason: 'mac-unreachable',
  inboxFailMessage: 'Can’t reach your Mac.',
  dirFailed: true,
  dirFailReason: 'mac-unreachable',
  dirFailMessage: 'Can’t reach your Mac.',
}

const SESSION = 'a'.repeat(64)
const draft = (row: string, text: string, more: { start?: string; revision?: number } = {}) => ({
  ...{
    id: `${SESSION}:${row}`,
    row,
    session: SESSION,
    title: row,
    key: 'k',
    version: '',
    start: '',
    revision: 0,
    text,
  },
  ...more,
})
const sentReply = (row: string, text: string, revision = 0) => ({
  ...{ id: `p-${row}`, draft: `${SESSION}:${row}`, text, revision },
})
type PlanInput = Parameters<typeof planReplies>[0][0]
const EMPTY: PlanInput = {
  ...{ drafts: [], sent: [], session: SESSION, openDraft: '', isDeliveryStuck: false, doubted: [], settled: [] },
}
const linesOf = (input: Partial<PlanInput>) =>
  planReplies([{ ...EMPTY, ...input }]).lines.map(
    line => `${line.title} ${line.isSent ? 'sent' : 'unsent'}: ${line.text}`,
  )

test('a saved reply is unconfirmed only while its exact words are the ones sent', () => {
  const drafts = [
    draft('sent', 'Ship it', { revision: 2 }),
    draft('edited', 'Ship it now', { revision: 3 }),
    draft('retyped', 'Ship it', { revision: 3 }),
  ]
  const sent = ['sent', 'edited', 'retyped'].map(row => sentReply(row, 'Ship it', 2))
  expect(linesOf({ drafts, sent })).toEqual([
    'sent sent: Ship it',
    'edited unsent: Ship it now',
    'edited sent: Ship it',
    'retyped unsent: Ship it',
    'retyped sent: Ship it',
  ])
})

test('a goal opened and left as it was is not listed, and one typed back after a send is', () => {
  const unedited = draft('goal', 'Ship A', { start: 'Ship A' })
  expect(linesOf({ drafts: [unedited] })).toEqual([])
  expect(planReplies([{ ...EMPTY, drafts: [unedited] }]).sessions).toEqual([])
  expect(
    linesOf({ drafts: [draft('goal', 'Ship A', { revision: 2 })], sent: [sentReply('goal', 'Ship B', 1)] }),
  ).toEqual(['goal unsent: Ship A', 'goal sent: Ship B'])
})

test('a goal on its way is listed only when its delivery is stuck or in doubt', () => {
  const sentGoal = { drafts: [draft('goal', 'Ship A')], sent: [sentReply('goal', 'Ship A')] }
  expect(linesOf(sentGoal)).toEqual([])
  expect(linesOf({ ...sentGoal, isDeliveryStuck: true })).toEqual(['goal sent: Ship A'])
  expect(linesOf({ ...sentGoal, doubted: ['p-goal'] })).toEqual(['goal sent: Ship A'])
})

test('words on a row that settled stay listed, unless the row itself shows them as the reply that closed it', () => {
  const settled = [
    { id: 'q1', feedback: 'Closed by the agent' },
    { id: 'q2', feedback: '↳ Sending: Ship it' },
    { id: 'q3', feedback: 'Closed by the agent' },
  ]
  const drafts = [draft('q1', 'Wait for the audit'), draft('q2', 'Ship it'), draft('q3', 'Tag it')]
  const sent = [sentReply('q2', 'Ship it'), sentReply('q3', 'Tag it')]
  expect(linesOf({ drafts, sent, settled })).toEqual(['q1 unsent: Wait for the audit', 'q3 sent: Tag it'])
})

test('a reply whose delivery is stuck is listed while its field holds newer words or none', () => {
  const sent = [sentReply('q1', 'Ship it')]
  const openDraft = `${SESSION}:q1`
  const newer = [draft('q1', 'Wait', { revision: 1 })]
  expect(linesOf({ drafts: newer, sent, openDraft })).toEqual([])
  expect(linesOf({ drafts: newer, sent, openDraft, isDeliveryStuck: true })).toEqual(['q1 sent: Ship it'])
  expect(linesOf({ drafts: [draft('q1', 'Ship it')], sent, openDraft, isDeliveryStuck: true })).toEqual([
    'q1 sent: Ship it',
  ])
})

test('one read brings the drafts with the unconfirmed replies, and neither when either cannot be read', async () => {
  const pending = { protocol: 2, journal: 'b'.repeat(32), session: SESSION, row: 'q1', key: 'k', text: 'Ship it' }
  const files: Record<string, unknown> = {
    'app:/data/drafts.json': [draft('q1', 'Wait', { revision: 1 })],
    [`app:/data/pending/${pending.journal}.json`]: { ...pending, draft: `${SESSION}:q1`, id: '' },
  }
  let isPendingReadable = true
  const storage = {
    fs: {
      readdir: async () => {
        if (!isPendingReadable) throw new Error('unreadable')
        return [`${pending.journal}.json`]
      },
      readFile: async (uri: string) => new TextEncoder().encode(JSON.stringify(files[uri])).buffer,
    },
  } as unknown as Storage
  const load = () =>
    loadSavedReplies(
      storage,
      async () => ({ entries: [] }),
      async () => 'Ship A',
    )
  expect(await load()).toMatchObject({ drafts: [{ text: 'Wait' }], sent: [{ text: 'Ship it' }] })
  isPendingReadable = false
  await expect(load()).rejects.toThrow('unreadable')
})

test('a goal draft saved before drafts kept their start is unedited only when it matches the goal', async () => {
  const { start: _start, ...old } = draft('goal', 'Ship A')
  const storage = {
    fs: { readdir: async () => [], readFile: async () => new TextEncoder().encode(JSON.stringify([old])).buffer },
  } as unknown as Storage
  const listedWhenGoalIs = async (goal: string) => {
    const { drafts } = await loadSavedReplies(
      storage,
      async () => ({ entries: [] }),
      async () => goal,
    )
    return linesOf({ drafts })
  }
  expect(await listedWhenGoalIs('Ship A')).toEqual([])
  expect(await listedWhenGoalIs('Ship B')).toEqual(['goal unsent: Ship A'])
})

test('the page reports an outage once, and an unread session list is not an empty one', () => {
  expect(planConnection([{ ...OUTAGE, dirEmpty: true }])).toMatchObject({
    readError: 'Can’t reach your Mac.',
    pageReportsOutage: true,
    isSessionListUnread: true,
  })
  expect(planConnection([OUTAGE])).toMatchObject({ pageReportsOutage: true, isSessionListUnread: false })
  expect(planConnection([{ ...BASE, ...LIVE, dirEmpty: true }])).toMatchObject({
    pageReportsOutage: false,
    isSessionListUnread: false,
  })
})

test('unreadable saved replies offer Try again and keep the reason for an outage', () => {
  expect(planConnection([{ ...BASE, ...LIVE, repliesFailed: true }])).toMatchObject({
    readError: 'Can’t read your saved replies.',
    canRetry: true,
    pageReportsOutage: false,
  })
  expect(planConnection([{ ...OUTAGE, repliesFailed: true }])).toMatchObject({
    readError: 'Can’t reach your Mac. Can’t read your saved replies.',
    canRetry: true,
    pageReportsOutage: true,
  })
  const offline = planConnection([{ ...BASE, ...LIVE, pageOnLine: false, repliesFailed: true }])
  expect(offline.readError).toContain('This device is offline.')
  expect(offline.readError).not.toContain('Your saved replies are kept.')
})
