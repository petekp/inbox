import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { RowPress } from '../../core/domain/presses'
import type { SessionSummary } from '../../core/domain/session-tree'
import { pressFileText } from '../../core/remote/herdr-press-write'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { writeSessionSummary } from '../../core/remote/session-summary'
import { sessionView } from '../../core/view/session-view'
import { summaryFiles } from '../../node-host/summary-files'
import { fakeHostWith } from '../../tests/session-script'
import { runSummaryScript } from '../../tests/summary-script'
import { createInbox } from '../src/host'
import { exclusiveRun, readState, updateState } from '../src/state'
import type { OmpState } from '../src/state'
import { call, deps, endWorld, isPending, pi, record, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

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
        makeHost: fakeHostWith<OmpState>({
          read: () => readState(w.dir, id),
          update: change => updateState(w.dir, id, change),
          exclusive: fn => exclusiveRun(w.dir, id, fn),
        }),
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
  const press = async (n: number, pressed: RowPress) => {
    const folder = join(stateFolder, 'presses', 's1')
    const pressId = `${w.clock}-a-${n}`
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, `${pressId}.json`), pressFileText(pressId, w.clock, pressed, NO_HOLDS))
    await call('session_branch', { type: 'session_branch' })
    const isApplied = () => summaryIn(stateFolder, 's1').pressOutcomes?.[pressId]?.outcome === 'applied'
    while (isPending(isApplied)) await Bun.sleep(10)
    await settle()
  }
  const titles = () => {
    const { findings, handedOff } = summaryIn(stateFolder, 's1')

    return { findings: findings.map(f => f.title), handedOff: handedOff?.map(row => `${row.kind}: ${row.title}`) }
  }
  expect(titles()).toEqual({ findings: ['Retry never backs off'], handedOff: [] })

  await press(1, { action: 'address', id })
  expect(titles()).toEqual({ findings: [], handedOff: ['finding: Retry never backs off'] })

  await press(2, { action: 'undo', id })
  expect(titles()).toEqual({ findings: ['Retry never backs off'], handedOff: [] })
})
