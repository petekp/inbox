import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { sessionKeyOf } from '../core/domain/session-tree'
import { writeSessionSummary } from '../core/remote/session-summary'
import { sessionSummaryOf } from '../core/remote/summary'
import { finishedResult } from '../core/runtime/press-effects'
import { localLast, pendingResult } from '../core/view/pressed'
import { DOT } from '../core/view/rows'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import { memoryFiles } from './memory-summary-files'
import { fakeHost } from './session-fake-host'
import { runSummaryScript } from './session-script'
import { question, withItems } from './ui-controller-helpers'

test('a written session summary lists each unfinished row once, through every state its press can have', async () => {
  const source = { client: 'claude-code' as const, sessionId: 's1', agent: 'Claude', projectFolder: null }
  await runSummaryScript(
    async () => {
      const { files, data } = memoryFiles(new Set([101]))
      const summaryFiles = {
        ...files,
        removeFiles: async (paths: readonly string[]) => void (await Promise.all(paths.map(files.remove))),
        removeEmptyFolder: async () => undefined,
        log: () => undefined,
      }

      return {
        makeHost: fakeHost,
        summaryAt: async (s, now) => {
          const written = { ...source, remoteActions: [], openDialog: null, env: {} }
          await writeSessionSummary(summaryFiles, '/state', written, s, sessionView(s, now, SETTLED_MS), now, 101)
          return JSON.parse(data.get('/state/summaries/claude-code-s1.json') ?? 'null')
        },
      }
    },
    (actual, expected, label) => expect(actual, label).toEqual(expected),
  )
})

test('a question answered with a request for its choices is not settled, since it comes back with them', () => {
  const answered = { kind: 'question' as const, ask: 'Which runtime?', how: 'answered' as const, at: 1 }
  const empty = emptySession()
  const closed = [
    { ...answered, id: 'q1', outcome: 'List the choices' },
    { ...answered, id: 'q2', outcome: 'Node' },
  ]
  const session = { ...empty, ledger: { ...empty.ledger, closed } }
  const summary = sessionSummaryOf({
    ...{ sessionKey: sessionKeyOf('local', 'local', 's'), sessionId: 's', provider: 'local', client: 'claude-code' },
    ...{ host: 'local', name: 's', project: null, agent: 'Claude', writtenAt: 2, session },
    view: sessionView(session, 2, SETTLED_MS, NO_HOLDS),
  })
  expect(summary.settled).toEqual(['q2'])
})

test('a message not sent and the result of an open after it stay two parts in the summary', () => {
  const refused = {
    ...{ kind: 'mark' as const, action: 'answer', text: 'Node', at: 2 },
    delivery: { state: 'failed' as const, reason: 'The session\nended' },
  }
  const pending = pendingResult([{ kind: 'open', target: 'page.html', name: 'the page' }], 3)
  const opened = localLast(refused, { action: 'open', text: 'Open' }, finishedResult(pending, ['no such file'], 3))
  const session = { ...withItems(emptySession(), [question('q1')]), lastActions: { q1: opened } }
  const summary = sessionSummaryOf({
    ...{ sessionKey: sessionKeyOf('local', 'local', 's'), sessionId: 's', provider: 'local', client: 'claude-code' },
    ...{ host: 'local', name: 's', project: null, agent: 'Claude', writtenAt: 4, session },
    view: sessionView(session, 4, SETTLED_MS, NO_HOLDS),
  })
  expect(summary.asks[0]?.feedback?.text.split(DOT)).toEqual([
    'Not sent: The session ended',
    'Could not open the page: no such file',
  ])
})
