import { expect, test } from 'bun:test'

import { readSession } from '../../core/remote/herdr-read'
import { READING_TEXT } from '../../core/view/banners'
import { screenOf } from '../src/screen'
import type { Followed } from '../src/follow'
import { demoEnvelopeText, lookPresses, uiOn } from './fixtures'

test('each case of the followed terminal draws its own message, and a read session draws the inbox', () => {
  const read = readSession(demoEnvelopeText())
  const cases: [Followed, Parameters<typeof screenOf>[1]][] = [
    [{ is: 'no-terminal' }, null],
    [{ is: 'no-inbox', terminal: 't1', program: 'zsh', isCodexOnSharedDaemon: false }, null],
    [{ is: 'ended', terminal: 't1' }, null],
    [{ is: 'session', terminal: 't1', sessionId: 's1', machine: null, appHome: null, agent: 'Claude' }, null],
    [
      { is: 'session', terminal: 't1', sessionId: 's1', machine: null, appHome: null, agent: 'Claude' },
      { is: 'missing' },
    ],
    [
      { is: 'session', terminal: 't1', sessionId: 's1', machine: null, appHome: null, agent: 'Claude' },
      { is: 'newer', format: 2 },
    ],
    [
      { is: 'session', terminal: 't1', sessionId: 's1', machine: null, appHome: null, agent: 'Claude' },
      { is: 'refused', reason: 'no agent' },
    ],
    [
      { is: 'session', terminal: 't1', sessionId: 's1', machine: null, appHome: null, agent: 'Claude' },
      { is: 'too-large' },
    ],
    [
      { is: 'session', terminal: 't1', sessionId: 's1', machine: null, appHome: null, agent: 'Claude' },
      { is: 'read-failed', reason: 'Error: EACCES' },
    ],
    [
      { is: 'session', terminal: 'box/t1', sessionId: 's1', machine: 'box', appHome: 'D:\\herdr', agent: 'Claude' },
      { is: 'unsupported' },
    ],
  ]
  const titles = cases.map(([f, r]) => {
    const s = screenOf(f, r, uiOn('needsYou'), lookPresses(r))
    return s.is === 'message' ? s.message.title : null
  })
  expect(titles.every(t => t !== null)).toBe(true)
  expect(new Set(titles).size).toBe(cases.length)
  expect(
    screenOf(
      { is: 'session', terminal: 't1', sessionId: 's1', machine: null, appHome: null, agent: 'Claude' },
      read,
      uiOn('needsYou'),
      lookPresses(read),
    ).is,
  ).toBe('inbox')
})

const hintOf = (followed: Followed) => {
  const s = screenOf(followed, null, uiOn('needsYou'), lookPresses(null))
  return s.is === 'message' ? s.message.hint : null
}

test('a Codex on the shared daemon says to start Codex with --no-daemon, once the look knows where it runs', () => {
  const codex = { is: 'no-inbox', terminal: 't1', program: 'Codex' } as const
  expect(hintOf({ ...codex, isCodexOnSharedDaemon: true })).toContain('codex --no-daemon')
  expect(hintOf({ ...codex, isCodexOnSharedDaemon: false })).toBe('Codex runs here without the inbox.')
  const asking = screenOf({ ...codex, isCodexOnSharedDaemon: null }, null, uiOn('needsYou'), lookPresses(null))
  expect(asking).toEqual({ is: 'message', message: { title: READING_TEXT, hint: null, isError: false } })
})
