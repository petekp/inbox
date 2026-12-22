import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { classifyFlip, formatFlipReport } from '../evals/regrade-report'
import { factsAfter, factsText } from '../evals/status-facts'
import { NO_FACTS, piece } from '../evals/replays/builders'

test('classifyFlip and formatFlipReport summarize every flip kind and detail line', () => {
  expect(classifyFlip(true, true)).toBe('unchanged-pass')
  expect(classifyFlip(false, false)).toBe('unchanged-fail')
  expect(classifyFlip(true, false)).toBe('pass->fail')
  expect(classifyFlip(false, true)).toBe('fail->pass')
  const { lines, summary } = formatFlipReport('model', 'exact', [
    { agent: 'claude', name: 'c1', run: 0, status: 'pass->fail', afterFailed: ['missing item'] },
    { agent: 'claude', name: 'c2', run: 0, status: 'fail->pass', beforeFailed: ['old regex'] },
    { agent: 'codex', name: 'c3', run: 0, status: 'unchanged-pass' },
    { agent: 'codex', name: 'c4', run: 0, status: 'unchanged-fail', afterFailed: ['still bad'] },
    { agent: 'agy', name: 'c5', run: 0, status: 'not-regradable', reason: 'caseInputs changed' },
  ])
  expect(summary).toEqual({
    'pass->fail': 1,
    'fail->pass': 1,
    'unchanged-pass': 1,
    'unchanged-fail': 1,
    'not-regradable': 1,
  })
  expect(lines[0]).toBe(
    'Flip report (model, exact): 1 pass->fail, 1 fail->pass, 2 unchanged (1 pass, 1 fail), 1 not-regradable',
  )
  expect(lines.some(l => l.includes('pass->fail') && l.includes('missing item'))).toBe(true)
  expect(lines.some(l => l.includes('fail->pass') && l.includes('old regex'))).toBe(true)
  expect(lines.some(l => l.includes('not-regradable') && l.includes('caseInputs changed'))).toBe(true)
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
  // Closed piece from replaced goal loses dangling ms-old ref, while open piece keeps 'some'.
  expect(after.pieces.find(p => p.id === 'done-work')?.serves).toBeUndefined()
  expect(after.pieces.find(p => p.id === 'next-work')?.serves).toBe('some')
  expect(factsText(after)).not.toContain('ms-old')
})
