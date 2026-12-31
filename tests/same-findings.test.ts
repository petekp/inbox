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

const listing = (findings: SummaryFinding[]) => ({
  findings,
  counts: { needsYou: 0, findings: findings.length, prs: 0 },
})
const lead = (findings: SummaryFinding[], changes: Partial<SessionSummary> = {}) =>
  session('lead', null, { ...listing(findings), ...changes })
const worker = (findings: SummaryFinding[], changes: Partial<SessionSummary> = {}) =>
  session('worker', 'lead', { ...listing(findings), ...changes })

type Unsure = { unread?: string[]; uncertain?: string[]; withoutInbox?: string[] }

const after = (
  known: SameFindings,
  summaries: SessionSummary[],
  now = NOW,
  { unread = [], uncertain = [], withoutInbox = [] }: Unsure = {},
) =>
  sameFindingsAfter(
    known,
    {
      tree: buildSessionTree(summaries),
      unread: unread.map(keyOf),
      uncertain: uncertain.map(keyOf),
      withoutInbox: withoutInbox.map(keyOf),
    },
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

  test('shows the copy while the session above lists fewer findings than it counts, or could not read its inbox', () => {
    const emptied = [lead([]), worker([COPY])]
    const counted = [lead([], { counts: { needsYou: 0, findings: 1, prs: 0 } }), worker([COPY])]
    const readFailed = buildScopedView({
      summaries: emptied,
      scope: FLEET,
      sameFindings: after(FOUND, emptied, NOW, { uncertain: ['lead'] }),
      readFailedKeys: [keyOf('lead')],
    })

    expect(after(FOUND, counted)).toBe(FOUND)
    expect(page(counted, FOUND).ids).toEqual(['f7'])
    expect(readFailed.findings.map(row => row.finding.id)).toEqual(['f7'])
  })

  test('shows the copy when the press above was undone in one app, and its session ended before the other app read it', () => {
    const both = [lead([LEAD]), worker([COPY])]
    const closed = [lead([]), worker([COPY])]
    const ended = [lead([LEAD], { state: 'ended' }), worker([COPY])]
    const handled = after(FOUND, closed, NOW + 1)
    const undone = after(handled, both, NOW + 2)

    expect(page(ended, after(mergedSameFindings(handled, undone), ended), { kind: 'all' }).ids).toEqual(['f7'])
    expect(page(closed, mergedSameFindings(FOUND, handled)).ids).toEqual([])
  })

  test('hides again when the session above records the fault again after its first row closed', () => {
    const again = { ...LEAD, id: 'f2', at: 2 }
    const reopened = [lead([again]), worker([COPY])]
    const closed = [lead([]), worker([COPY])]
    const ended = [lead([again], { state: 'ended' }), worker([COPY])]
    const handled = after(FOUND, closed, NOW + 1)
    const recordedAgain = after(handled, reopened, NOW + 2)
    const inEitherOrder = [mergedSameFindings(handled, recordedAgain), mergedSameFindings(recordedAgain, handled)]

    for (const same of [recordedAgain, ...inEitherOrder]) {
      expect(page(reopened, same).ids).toEqual(['f2'])
      expect(page(ended, after(same, ended), { kind: 'all' }).ids).toEqual(['f7'])
      expect(page(closed, after(same, closed)).ids).toEqual([])
    }
  })

  test('stays hidden after two apps join their pairs, when it was recorded again before its first row closed', () => {
    const again = { ...LEAD, id: 'f2', at: 2 }
    const both = [lead([LEAD, again]), worker([COPY])]
    const reopened = [lead([again]), worker([COPY])]
    const closed = [lead([]), worker([COPY])]
    const mine = after(FOUND, reopened, NOW + 2)

    for (const theirs of [after(FOUND, both, NOW + 1), after([], both, NOW + 1)]) {
      const joined = mergedSameFindings(mine, theirs)
      expect(page(reopened, joined).ids).toEqual(['f2'])
      expect(page(closed, after(joined, closed, NOW + 3)).ids).toEqual([])
    }
  })

  test('shows when its fault was recorded again after its first row closed, and that session ended with it open', () => {
    const closed = [lead([]), worker([COPY])]
    const handled = after(FOUND, closed, NOW + 1)
    const again = [
      { ...LEAD, id: 'f2', at: 2 },
      { ...LEAD, id: 'f3', at: 3 },
    ]
    const twice = [lead(again), worker([COPY])]
    const ended = [lead(again, { state: 'ended' }), worker([COPY])]

    for (const same of [handled, after(handled, twice, NOW + 2)]) {
      expect(page(twice, same).ids).toEqual(['f2', 'f3'])
      expect(page(ended, after(same, ended, NOW + 3), { kind: 'all' }).ids).toEqual(['f7'])
    }
  })

  test('stays on the page of its own session once the row above was handled', () => {
    const closed = [lead([]), worker([COPY])]

    expect(page(closed, after(FOUND, closed), { kind: 'fleet', rootKey: keyOf('worker') }).ids).toEqual(['f7'])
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

  test('both show when one finding of the other session matches each', () => {
    const page1 = finding(
      'f8',
      'The retry button on the import page sends the file twice after a timeout',
      'src/a/retry.ts',
    )
    const page2 = finding(
      'f9',
      'The retry button on the import page sends the file twice after a timeout',
      'src/b/retry.ts',
    )
    const broad = finding('f1', 'The retry button on the import page sends the file twice after a timeout', null)
    const below = [lead([broad]), worker([page1, page2])]
    const above = [lead([page1, page2]), worker([broad])]

    expect(page(below, after([], below)).count).toBe(3)
    expect(page(above, after([], above)).count).toBe(3)
  })

  test('both show when a row of the session above matches one in each of two sessions below', () => {
    const inWorker = { ...COPY, path: 'src/a/retry.ts' }
    const inSecond = { ...COPY, path: 'src/b/retry.ts' }
    const second = session('second', 'lead', listing([inSecond]))
    const open = [lead([{ ...LEAD, path: null }]), worker([inWorker]), second]
    const closed = [lead([]), worker([inWorker]), second]
    const same = after([], open)

    expect(page(open, same).count).toBe(3)
    expect(page(closed, after(same, closed)).ids).toEqual(['f7', 'f7'])
  })

  test('each still shows once the other one closed, after a restart too', () => {
    const inSecond = { ...COPY, path: 'src/b/retry.ts' }
    const second = session('second', 'lead', listing([inSecond]))
    const row = { ...LEAD, path: null }
    const doubtful = after([], [lead([row]), worker([COPY]), second])
    const saved = sameFindingsFrom(sameFindingsText(doubtful)) ?? []
    const oneLeft = [lead([row]), worker([]), second]
    const closed = [lead([]), worker([]), second]
    const known = after(saved, oneLeft)

    expect(page(oneLeft, known).ids).toEqual(['f1', 'f7'])
    expect(page(closed, after(known, closed)).ids).toEqual(['f7'])
  })

  test('the second shows when it is recorded after the first closed, in any session', () => {
    const later = { ...COPY, id: 'f9', path: 'src/b/retry.ts', at: 2 }
    const row = { ...LEAD, path: null }
    const second = session('second', 'lead', listing([later]))
    const same = after(after([], [lead([row]), worker([COPY])]), [lead([row]), worker([])])

    for (const below of [[worker([later])], [worker([]), second]]) {
      const open = [lead([row]), ...below]
      const closed = [lead([]), ...below]
      const known = after(same, open, NOW + SAME_KEEP_MS)

      expect(page(open, known).ids).toEqual(['f1', 'f9'])
      expect(page(closed, after(known, closed)).ids).toEqual(['f9'])
    }
  })

  test('none is hidden while a session that could hold the other one is not read', () => {
    const second = session('second', 'lead', listing([]))
    const summaries = [lead([LEAD]), worker([COPY]), second]
    const waiting = after([], summaries, NOW, { unread: ['second'] })

    expect(page(summaries, waiting).ids).toEqual(['f1', 'f7'])
    expect(page(summaries, after(waiting, summaries)).ids).toEqual(['f1'])
  })

  test('a session that never saved an inbox keeps no two others from pairing, and settles no known pair', () => {
    const summaries = [lead([LEAD]), worker([COPY]), session('second', 'lead', listing([]))]
    const without = { uncertain: ['second'], withoutInbox: ['second'] }
    const leadGone = after(FOUND, [lead([]), worker([COPY])], NOW, { uncertain: ['lead'], withoutInbox: ['lead'] })

    expect(page(summaries, after([], summaries, NOW, { uncertain: ['second'] })).ids).toEqual(['f1', 'f7'])
    expect(page(summaries, after([], summaries, NOW, without)).ids).toEqual(['f1'])
    expect(leadGone).toBe(FOUND)
  })

  test('two apps together hide no finding that each of them would show', () => {
    const row = { ...LEAD, path: null }
    const first = [lead([row]), worker([{ ...COPY, path: 'src/a/retry.ts' }])]
    const second = [lead([row]), worker([{ ...COPY, id: 'f8', at: 2, path: 'src/b/retry.ts' }])]
    const closed = [lead([]), second[1] ?? worker([])]
    const theirs = after([], second, NOW + 1)
    const mine = after(mergedSameFindings(after([], first), theirs), second, NOW + 2)
    const merged = mergedSameFindings(mine, theirs)

    expect(page(second, merged).ids).toEqual(['f1', 'f8'])
    expect(page(closed, after(merged, closed, NOW + 3)).ids).toEqual(['f8'])
  })

  test('the lowest of three sessions shows when only the middle one names both', () => {
    const third = (findings: SummaryFinding[]) => session('third', 'worker', listing(findings))
    const top = { ...LEAD, path: 'src/a/retry.ts' }
    const middle = { ...COPY, path: null }
    const lowest = { ...COPY, id: 'f9', path: 'src/b/retry.ts' }
    const all = [lead([top]), worker([middle]), third([lowest])]
    const topClosed = [lead([]), worker([middle]), third([lowest])]
    const middleFirst = after(after([], [lead([]), worker([middle]), third([lowest])]), all)

    expect(page(all, after([], all)).ids).toEqual(['f1', 'f7', 'f9'])
    expect(page(all, middleFirst).ids).toEqual(['f1', 'f7'])
    expect(page(topClosed, after(after([], all), topClosed)).ids).toEqual(['f7', 'f9'])
  })

  test('both show when only one title says not', () => {
    const titles = [
      ['Login token is logged', 'Login token is not logged'],
      ['The export keeps empty rows', "The export doesn't keep empty rows"],
    ] as const

    for (const [said, denied] of titles) {
      const open = [lead([finding('f1', said)]), worker([finding('f7', denied)])]

      expect(page(open, after([], open)).ids).toEqual(['f1', 'f7'])
    }
  })

  test('a new finding shows when its session counts its ids from 1 again', () => {
    const closed = [lead([]), worker([COPY])]
    const handled = after(FOUND, closed)
    const renewed = [lead([]), worker([{ ...OTHER, id: COPY.id, at: 2 }])]

    expect(page(renewed, after(handled, renewed)).ids).toEqual(['f7'])
  })

  test('both show in two repositories, unless they name one file by its full path', () => {
    const at = (project: string, repo: string) => ({ project, repo })
    const [shop, site] = [at('/work/shop', 'acme/shop'), at('/work/site', 'acme/site')]
    const full = { ...LEAD, path: `/work/site/${PATH}:12` }
    const short = [lead([LEAD], shop), worker([COPY], site)]
    const named = [lead([full], shop), worker([COPY], site)]
    const oneRepo = [lead([LEAD], shop), worker([COPY], { ...shop, project: '/trees/shop-2' })]

    expect(page(short, after([], short)).count).toBe(2)
    expect(page(named, after([], named)).ids).toEqual(['f1'])
    expect(page(oneRepo, after([], oneRepo)).ids).toEqual(['f1'])
  })

  test('two sessions with none above the other keep both rows', () => {
    const siblings = [lead([]), worker([COPY]), session('second', 'lead', listing([LEAD]))]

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
  test('is the same list when nothing changed, and drops a pair 30 days after either row was open', () => {
    const both = [lead([LEAD]), worker([COPY])]
    const closed = [lead([]), worker([])]

    expect(after(FOUND, both)).toBe(FOUND)
    expect(after(FOUND, closed, NOW + SAME_KEEP_MS - 1).length).toBe(1)
    expect(after(FOUND, closed, NOW + SAME_KEEP_MS)).toEqual([])
    expect(after(FOUND, both, NOW + SAME_KEEP_MS).map(pair => pair.seenAt)).toEqual([NOW + SAME_KEEP_MS])
  })

  test('joins what two apps found, with one pair for each row', () => {
    const [pair] = FOUND
    if (pair === undefined) throw new Error('no pair was found')
    const handled = [{ ...pair, isHandled: true, changedAt: NOW + 1 }]
    const other = { ...pair, upper: { ...pair.upper, id: 'f2' }, lower: { ...pair.lower, id: 'f9' } }
    const sameUpper = { ...pair, lower: { ...pair.lower, id: 'f9' } }

    expect(mergedSameFindings(FOUND, FOUND)).toBe(FOUND)
    expect(mergedSameFindings(FOUND, handled)).toEqual(handled)
    expect(mergedSameFindings(handled, FOUND)).toBe(handled)
    expect(mergedSameFindings(FOUND, [other])).toEqual([pair, other])
    expect(mergedSameFindings(FOUND, [sameUpper])).toBe(FOUND)
    expect(mergedSameFindings(FOUND, [{ ...pair, isCertain: false, foundAt: NOW + 1 }])).toBe(FOUND)
    expect(mergedSameFindings(FOUND, [{ ...pair, isCertain: false, foundAt: NOW - 1 }])[0]?.isCertain).toBe(false)
  })

  test('reads a damaged file as none, and leaves one of another format alone', () => {
    expect(sameFindingsFrom(sameFindingsText(FOUND))).toEqual(FOUND)
    expect(sameFindingsFrom(null)).toEqual([])
    expect(sameFindingsFrom('{"format":1,"pairs":[{"upper":3},null]}')).toEqual([])
    expect(sameFindingsFrom('{')).toEqual([])
    expect(sameFindingsFrom('{"format":2,"pairs":[]}')).toBeNull()
  })
})
