import { expect, test } from 'bun:test'
import { findUnconfirmed } from '../client-recovery'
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

test('a saved reply is unconfirmed only while its exact words are the ones sent', () => {
  const saved = (id: string, text: string, revision: number) => ({
    ...{ id, text, revision, row: id, session: 's', title: id, key: 'k', version: '', start: '' },
  })
  const drafts = [saved('sent', 'Ship it', 2), saved('edited', 'Ship it now', 3), saved('retyped', 'Ship it', 3)]
  const sent = ['sent', 'edited', 'retyped'].map(draft => ({ id: `p-${draft}`, draft, text: 'Ship it', revision: 2 }))
  expect(findUnconfirmed([drafts, sent])).toEqual({ ids: ['sent'] })
  expect(findUnconfirmed([drafts, []])).toEqual({ ids: [] })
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
  expect(planConnection([{ ...BASE, ...LIVE, draftsFailed: true }])).toMatchObject({
    readError: 'Can’t read your saved replies. Try again.',
    canRetry: true,
    pageReportsOutage: false,
  })
  expect(planConnection([{ ...OUTAGE, draftsFailed: true }])).toMatchObject({
    readError: 'Can’t reach your Mac. Can’t read your saved replies. Try again.',
    canRetry: true,
    pageReportsOutage: true,
  })
  const offline = planConnection([{ ...BASE, ...LIVE, pageOnLine: false, draftsFailed: true }])
  expect(offline.readError).toContain('This device is offline.')
  expect(offline.readError).not.toContain('Your saved replies are kept.')
})
