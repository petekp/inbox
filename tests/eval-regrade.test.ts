import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { classifyFlip, formatFlipReport, matchExpectedRuns, regradeExitCode } from '../evals/regrade-report'
import { factsAfter, factsText } from '../evals/status-facts'
import { NO_FACTS, piece } from '../evals/replays/builders'

test('classifyFlip, matchExpectedRuns, caveats, and regradeExitCode cover all flip kinds and completeness rules', () => {
  expect(classifyFlip([], [])).toBe('unchanged-pass')
  expect(classifyFlip(['a'], ['a'])).toBe('unchanged-fail')
  expect(classifyFlip([], ['a'])).toBe('pass->fail')
  expect(classifyFlip(['a'], [])).toBe('fail->pass')
  expect(classifyFlip(['a'], ['b'])).toBe('changed')
  expect(classifyFlip([], [], ['step 1 r: isOpportunity true -> false'])).toBe('changed')

  const { lines, summary, flips, graded, incomplete } = formatFlipReport(
    'model',
    'migrate',
    [
      { agent: 'claude', name: 'c1', run: 0, status: 'pass->fail', afterFailed: ['missing item'] },
      { agent: 'claude', name: 'c2', run: 0, status: 'fail->pass', beforeFailed: ['old regex'] },
      { agent: 'claude', name: 'c3', run: 0, status: 'changed', beforeFailed: ['old'], afterFailed: ['new'] },
      { agent: 'codex', name: 'c4', run: 0, status: 'unchanged-pass', incomplete: true },
      { agent: 'codex', name: 'c5', run: 0, status: 'unchanged-fail', afterFailed: ['still bad'] },
      { agent: 'agy', name: 'c6', run: 0, status: 'not-regradable', reason: 'caseInputs changed' },
    ],
    { dirtyRuns: 2, unverifiedPrompts: 1, unverifiedInputs: 3 },
  )
  expect(summary).toEqual({
    'pass->fail': 1,
    'fail->pass': 1,
    changed: 1,
    'unchanged-pass': 1,
    'unchanged-fail': 1,
    'not-regradable': 1,
  })
  expect({ flips, graded, incomplete }).toEqual({ flips: 3, graded: 5, incomplete: 1 })
  expect(lines[1]).toBe('Caveats (migrate): 2 dirty, 1 unverified prompts, 3 unverified inputs')

  // Shared completeness: rejects empty expected and duplicate runs in the same scope, allows distinct scopes, and flags unexpected runs.
  expect(() => matchExpectedRuns([], [], new Set())).toThrow()
  const seen = new Set<string>()
  const m = matchExpectedRuns(
    [
      { agent: 'claude', name: 'c1', run: 0 },
      { agent: 'claude', name: 'c1', run: 1 },
    ],
    [{ agent: 'claude', name: 'c1', run: 0 }],
    seen,
    'run-1',
  )
  expect(m.map(x => x.saved !== null)).toEqual([true, false])
  expect(() =>
    matchExpectedRuns(
      [{ agent: 'claude', name: 'c1', run: 0 }],
      [{ agent: 'claude', name: 'c1', run: 0 }],
      seen,
      'run-1',
    ),
  ).toThrow('duplicate')
  expect(
    matchExpectedRuns(
      [{ agent: 'claude', name: 'c1', run: 0 }],
      [{ agent: 'claude', name: 'c1', run: 0 }],
      seen,
      'run-2',
    ).length,
  ).toBe(1)
  const unexp = matchExpectedRuns(
    [{ agent: 'claude', name: 'c1', run: 0 }],
    [{ agent: 'claude', name: 'c2', run: 0 }],
    new Set(),
    'run-3',
  )
  expect(unexp.some(x => x.unexpected === true && x.expected.name === 'c2')).toBe(true)

  // Exit codes: 3 stopped > 2 zero/notRegradable > 4 exact flips > 1 failed > 2 incomplete > 0 pass.
  expect(
    regradeExitCode({
      stopped: 'x',
      mode: 'exact',
      graded: 1,
      notRegradable: 0,
      incomplete: 0,
      flips: 0,
      failed: false,
    }),
  ).toBe(3)
  expect(
    regradeExitCode({
      stopped: null,
      mode: 'exact',
      graded: 0,
      notRegradable: 0,
      incomplete: 0,
      flips: 0,
      failed: false,
    }),
  ).toBe(2)
  expect(
    regradeExitCode({
      stopped: null,
      mode: 'exact',
      graded: 1,
      notRegradable: 0,
      incomplete: 0,
      flips: 1,
      failed: false,
    }),
  ).toBe(4)
  expect(
    regradeExitCode({
      stopped: null,
      mode: 'migrate',
      graded: 1,
      notRegradable: 0,
      incomplete: 0,
      flips: 1,
      failed: false,
    }),
  ).toBe(0)
  expect(
    regradeExitCode({
      stopped: null,
      mode: 'exact',
      graded: 1,
      notRegradable: 0,
      incomplete: 1,
      flips: 0,
      failed: false,
    }),
  ).toBe(2)
  expect(
    regradeExitCode({
      stopped: null,
      mode: 'exact',
      graded: 1,
      notRegradable: 0,
      incomplete: 1,
      flips: 0,
      failed: true,
    }),
  ).toBe(1)
  expect(
    regradeExitCode({
      stopped: null,
      mode: 'exact',
      graded: 1,
      notRegradable: 0,
      incomplete: 0,
      flips: 0,
      failed: false,
    }),
  ).toBe(0)
})

test('status facts render serves="some" cleanly and drop stale milestone refs on closed pieces across goal changes', () => {
  const start = {
    ...NO_FACTS,
    focus: 'shipping 2.5',
    focusMatch: '2\\.5',
    goal: {
      text: 'Ship 2.5',
      match: '2\\.5',
      milestones: [{ id: 'ms-old', name: 'Old milestone', match: 'old', state: 'done' as const }],
    },
    pieces: [
      piece({ id: 'done-work', names: ['Old work'], match: 'old', state: 'done', stands: 'merged', serves: 'ms-old' }),
      piece({
        id: 'next-work',
        names: ['PDF export'],
        match: 'pdf',
        state: 'working',
        stands: 'started',
        serves: 'some',
      }),
    ],
    changed: [],
  }
  expect(factsText(start)).toContain('It serves a milestone of the goal.')
  const after = factsAfter(start, {
    goal: { text: 'Ship 2.6', match: '2\\.6', milestones: [] },
  })
  expect(after.pieces.find(p => p.id === 'done-work')?.serves).toBeUndefined()
  expect(after.pieces.find(p => p.id === 'next-work')?.serves).toBe('some')
  expect(factsText(after)).not.toContain('ms-old')
})
