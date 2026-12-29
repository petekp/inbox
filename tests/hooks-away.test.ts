import { expect, mock } from 'claude-code/testing'
import { AWAY_MS } from '../core/domain/presence'
import { SESSION_VERSION } from '../core/domain/session-version'
import { emptySession } from '../core/view/session-files'
import type { Session } from '../types'
import { AWAY_ANSWER, AWAY_TEXT, leftWithWork } from './away-helpers'
import { w, world } from './hooks-world'
import { test } from './test-with-timeout'

const NOW = 1_000_000_000
const MIN = 60_000

test('the mod tells what changed once, when four hours pass with the session open', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const prompts: string[] = []
  world($, on, prompts)
  w.ledgerReply = AWAY_ANSWER
  const s = leftWithWork(emptySession(), NOW + 5 * MIN)
  w.stored.set('s:session-1', JSON.stringify({ version: SESSION_VERSION, savedAt: NOW, ...s }))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(prompts).toHaveLength(0)

  for (let minute = 0; minute < 8; minute++) await clock.advance(MIN)
  await clock.settle()
  const saved = JSON.parse(w.stored.get('s:session-1') ?? '{}') as Session
  expect(prompts).toHaveLength(1)
  expect(saved.presence.awayNote?.answer?.sentences.map(x => x.text)).toEqual([AWAY_TEXT])
  expect(saved.presence.lastHere?.at).toBe(NOW + 5 * MIN - AWAY_MS)
})
