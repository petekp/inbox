import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { buildSessionTree, type SessionSummary, type SummaryFinding } from '../core/domain/session-tree'
import { coordinatorPage } from '../core/view/coordinator-page'
import {
  hasOtherFile,
  mergedSameFindings,
  SAME_KEEP_MS,
  sameFindingsAfter,
  sameFindingsFrom,
  sameFindingsText,
  type SameFindings,
} from '../core/view/same-findings'
import { buildScopedView } from '../core/view/scoped-view'
import type { Scope } from '../core/domain/session-tree'
import { damaged, keyOf, session } from './scoped-sessions'

const NOW = 1_000_000
const PATH = 'src/import/retry.ts'
const FLEET: Scope = { kind: 'fleet', rootKey: keyOf('lead') }

const finding = (id: string, title: string, path: string | null = PATH): SummaryFinding => ({
  id,
  kind: 'issue',
  title,
  detail: null,
  path,
  at: 1,
  rowVersion: null,
})

const LEAD = finding('f1', 'The import page retry button sends a file twice when pressed')
const COPY = finding('f7', 'The retry button on the import page sends the file twice')
const OTHER = finding('f8', 'The import page keeps its spinner after a failed upload')

const lead = (findings: SummaryFinding[], changes: Partial<SessionSummary> = {}) =>
  session('lead', null, { findings, ...changes })
const worker = (findings: SummaryFinding[], changes: Partial<SessionSummary> = {}) =>
  session('worker', 'lead', { findings, ...changes })

type Unsure = { unread?: string[]; uncertain?: string[] }

const after = (
  known: SameFindings,
  summaries: SessionSummary[],
  now = NOW,
  { unread = [], uncertain = [] }: Unsure = {},
) =>
  sameFindingsAfter(
    known,
    { tree: buildSessionTree(summaries), unread: unread.map(keyOf), uncertain: uncertain.map(keyOf) },
    now,
  )

function page(summaries: SessionSummary[], sameFindings: SameFindings, scope: Scope = FLEET, unread: string[] = []) {
  const view = buildScopedView({ summaries, scope, sameFindings, unreadSessionKeys: unread.map(keyOf) })
  return { ids: view.findings.map(row => row.finding.id), count: view.counts.findings }
}

const FOUND = after([], [lead([LEAD]), worker([COPY])])

describe('the same fault in two sessions', () => {
  test('shows once, as the row of the session above, in either order of recording', () => {
    const recordedFirst = after([], [lead([]), worker([COPY])])
    const both = [lead([LEAD]), worker([COPY])]

    expect(page([lead([]), worker([COPY])], recordedFirst)).toEqual({ ids: ['f7'], count: 1 })
    expect(page(both, after(recordedFirst, both))).toEqual({ ids: ['f1'], count: 1 })
    expect(page(both, FOUND, { kind: 'all' })).toEqual({ ids: ['f1'], count: 1 })
  })

  test('leaves the copy out of a coordinator page and its count', () => {
    const view = buildScopedView({
      summaries: [lead([LEAD]), worker([COPY, OTHER])],
      scope: FLEET,
      sameFindings: FOUND,
    })
    const { issues, counts } = coordinatorPage(view, keyOf('lead'), [])

    expect(issues.map(row => row.finding.id)).toEqual(['f8'])
    expect(counts.findings).toBe(1)
  })

  test('stays on the page of the session that found it', () => {
    const both = [lead([LEAD]), worker([COPY])]

    expect(page(both, FOUND, { kind: 'session', sessionKey: keyOf('worker') }).ids).toEqual(['f7'])
    expect(page(both, FOUND, { kind: 'fleet', rootKey: keyOf('worker') }).ids).toEqual(['f7'])
  })

  test('does not come back once the row above changed its words and file and closed', () => {
    const reworded = [lead([finding('f1', 'Uploads need a request id', 'src/server/upload.ts')]), worker([COPY])]
    const changed = after(FOUND, reworded)
    const closed = [lead([]), worker([COPY])]
    const handled = after(changed, closed)
    const ended = [lead([], { state: 'ended' }), worker([COPY])]

    expect(page(reworded, changed).ids).toEqual(['f1'])
    expect(page(closed, changed)).toEqual({ ids: [], count: 0 })
    expect(page(closed, handled)).toEqual({ ids: [], count: 0 })
    expect(page(ended, after(handled, ended), { kind: 'all' }).ids).toEqual([])
    expect(page(closed, sameFindingsFrom(sameFindingsText(handled)) ?? []).ids).toEqual([])
  })

  test('shows the copy when the session above ended with the fault open, or cannot be read', () => {
    const ended = [lead([LEAD], { state: 'ended' }), worker([COPY])]
    const unreachable = [lead([], { state: 'unreachable' }), worker([COPY])]
    const summaries = [lead([]), worker([COPY])]
    const unusable = buildScopedView({
      summaries,
      scope: FLEET,
      sameFindings: after(FOUND, summaries, NOW, { uncertain: ['lead'] }),
      degradedSources: [damaged('lead')],
    })

    expect(page(ended, after(FOUND, ended), { kind: 'all' }).ids).toEqual(['f7'])
    expect(page(unreachable, after(FOUND, unreachable), { kind: 'all' }).ids).toEqual(['f7'])
    expect(unusable.findings.map(row => row.finding.id)).toEqual(['f7'])
  })

  test('holds the copy back while the session above is not read yet', () => {
    const summaries = [lead([], { writtenAt: 0 }), worker([COPY])]
    const same = after(FOUND, summaries, NOW, { unread: ['lead'] })

    expect(same).toBe(FOUND)
    expect(page(summaries, same, FLEET, ['lead']).ids).toEqual([])
  })

  test('shows the row above again when its press is undone', () => {
    const both = [lead([LEAD]), worker([COPY])]
    const handled = after(FOUND, [lead([]), worker([COPY])])

    expect(after(handled, both).map(pair => pair.isHandled)).toEqual([false])
    expect(page(both, handled).ids).toEqual(['f1'])
  })
})

describe('two different faults', () => {
  test('both show in one file, and in two files with the same words', () => {
    const inOneFile = [lead([LEAD]), worker([OTHER])]
    const inTwoFiles = [lead([LEAD]), worker([{ ...COPY, path: 'src/export/retry-all.ts' }])]

    expect(page(inOneFile, after([], inOneFile))).toEqual({ ids: ['f1', 'f8'], count: 2 })
    expect(page(inTwoFiles, after([], inTwoFiles)).count).toBe(2)
  })

  test('two sessions with none above the other keep both rows', () => {
    const siblings = [lead([]), worker([COPY]), session('second', 'lead', { findings: [LEAD] })]

    expect(page(siblings, after([], siblings)).count).toBe(2)
  })
})

describe('the file a finding names', () => {
  const at = (path: string | null, project: string | null = null) => ({ path, project })

  test('is the same with or without its folder and line', () => {
    expect(hasOtherFile(at('/work/app/src/a.ts:12', '/work/app'), at('src/a.ts'))).toBe(false)
    expect(hasOtherFile(at('/trees/one/src/a.ts', '/trees/one'), at('/work/app/src/a.ts', '/work/app/'))).toBe(false)
    expect(hasOtherFile(at('src/a.ts#L3-L9'), at('./src/a.ts:3:1'))).toBe(false)
    expect(hasOtherFile(at(null), at('src/a.ts'))).toBe(false)
  })

  test('differs by name or by folder', () => {
    expect(hasOtherFile(at('src/a.ts'), at('src/ba.ts'))).toBe(true)
    expect(hasOtherFile(at('core/index.ts'), at('hooks/index.ts'))).toBe(true)
  })
})

describe('what is kept of the pairs', () => {
  test('is the same list when nothing changed, and drops a pair 30 days after its copy was open', () => {
    const both = [lead([LEAD]), worker([COPY])]
    const closed = [lead([]), worker([])]

    expect(after(FOUND, both)).toBe(FOUND)
    expect(after(FOUND, closed, NOW + SAME_KEEP_MS - 1).length).toBe(1)
    expect(after(FOUND, closed, NOW + SAME_KEEP_MS)).toEqual([])
    expect(after(FOUND, both, NOW + SAME_KEEP_MS).map(pair => pair.seenAt)).toEqual([NOW + SAME_KEEP_MS])
  })

  test('joins what two apps found, handled in either', () => {
    const [pair] = FOUND
    if (pair === undefined) throw new Error('no pair was found')
    const handled = [{ ...pair, isHandled: true }]
    const elsewhere = [{ ...pair, lower: { ...pair.lower, id: 'f9' } }]

    expect(mergedSameFindings(FOUND, FOUND)).toBe(FOUND)
    expect(mergedSameFindings(FOUND, handled)).toEqual(handled)
    expect(mergedSameFindings(FOUND, elsewhere)).toEqual([pair, ...elsewhere])
  })

  test('reads a damaged file as none, and leaves one of another format alone', () => {
    expect(sameFindingsFrom(sameFindingsText(FOUND))).toEqual(FOUND)
    expect(sameFindingsFrom(null)).toEqual([])
    expect(sameFindingsFrom('{"format":1,"pairs":[{"upper":3},null]}')).toEqual([])
    expect(sameFindingsFrom('{')).toEqual([])
    expect(sameFindingsFrom('{"format":2,"pairs":[]}')).toBeNull()
  })
})
