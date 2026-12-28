import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { writeSessionSummary } from '../core/remote/session-summary'
import { sessionView } from '../core/view/session-view'
import { SETTLED_MS } from '../core/view/timing'
import { memoryFiles } from './memory-summary-files'
import { fakeHost } from './session-fake-host'
import { runSummaryScript } from './session-script'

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
