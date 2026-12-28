import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { RowPress } from '../../core/domain/presses'
import type { SessionSummary } from '../../core/domain/session-tree'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { writeSessionSummary } from '../../core/remote/session-summary'
import { sessionView } from '../../core/view/session-view'
import { summaryFiles } from '../../node-host/summary-files'
import { press } from '../../core/runtime/host-press'
import { fakeHostWith, runSummaryScript } from '../../tests/session-script'
import { createInbox } from '../src/host'
import { exclusiveRun, readState, updateState } from '../src/state'
import type { OmpState } from '../src/state'
import { call, deps, endWorld, pi, record, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

const storageOf = (id: string) => ({
  read: () => readState(w.dir, id),
  update: (change: Parameters<typeof updateState>[2]) => updateState(w.dir, id, change),
  exclusive: <T>(fn: () => Promise<T>) => exclusiveRun(w.dir, id, fn),
})

const summaryIn = (folder: string, id: string): SessionSummary =>
  JSON.parse(readFileSync(join(folder, 'summaries', `omp-${id}.json`), 'utf8'))

test("an omp session's summary lists each unfinished row once, through every state its press can have", async () => {
  const folder = join(w.dir, 'state')
  let sessions = 0
  await runSummaryScript<OmpState>(
    async () => {
      const id = `script-${++sessions}`
      const source = { client: 'omp' as const, sessionId: id, agent: 'omp', projectFolder: null, remoteActions: [] }

      return {
        makeHost: fakeHostWith<OmpState>(storageOf(id)),
        summaryAt: async (s, now) => {
          const files = summaryFiles(() => undefined)
          const view = sessionView(s, now, SETTLED_MS)
          await writeSessionSummary(files, folder, { ...source, openDialog: null, env: {} }, s, view, now, process.pid)
          return summaryIn(folder, id)
        },
      }
    },
    (actual, expected, label) => expect(actual, label).toEqual(expected),
  )
})

test('the summary omp writes moves a finding to the handed-off list at its Fix press and back when the Fix is canceled', async () => {
  const stateFolder = join(w.dir, 'state')
  createInbox(pi(), { ...deps(), stateFolder })
  await call('session_start', { type: 'session_start' })
  await record({ kind: 'finding', finding_kind: 'issue', title: 'Retry never backs off', detail: 'It spins.' })
  await settle()
  const id = state().ledger.findings[0].id as string
  const { host } = fakeHostWith<OmpState>(storageOf('s1'))(async () => null)
  const pressed = async (rowPress: RowPress) => {
    await press(host, rowPress, false, NO_HOLDS)
    await call('session_branch', { type: 'session_branch' })
    await settle()
  }
  const titles = () => {
    const { findings, handedOff } = summaryIn(stateFolder, 's1')

    return { findings: findings.map(f => f.title), handedOff: handedOff?.map(row => `${row.kind}: ${row.title}`) }
  }
  expect(titles()).toEqual({ findings: ['Retry never backs off'], handedOff: [] })

  await pressed({ action: 'address', id })
  expect(titles()).toEqual({ findings: [], handedOff: ['finding: Retry never backs off'] })

  await pressed({ action: 'undo', id })
  expect(titles()).toEqual({ findings: ['Retry never backs off'], handedOff: [] })
})
