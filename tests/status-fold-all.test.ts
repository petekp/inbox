import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { foldAllOn } from '../core/view/fold-all'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import { MORE_OPEN_ID } from '../core/view/status-work-folds'
import { EMPTY } from '../core/domain/ledger'
import { withChild } from '../core/domain/status-children'
import { after, MIN } from './status-helpers'

test('the fold-all key opens a shut fold of work whose hidden parent is open, then folds both', () => {
  const start = after(
    null,
    'GOAL: Import ready | working Copy; queued Script\nNEW: working | Dark mode | toggle drawn\nNEW: working | Logo | drawn',
    MIN,
  )
  const o = ['Check colors', 'Check contrast'].reduce(
    (status, name, n) =>
      withChild(
        status,
        { ref: `r${n}`, kind: 'subagent', name, startedAt: 2 * MIN, endedAt: null, lastActivityAt: 3 * MIN },
        3 * MIN,
      ) ?? status,
    after(start, 'SERVES: s1 | -\nSERVES: s2 | -', 2 * MIN),
  )
  const overview = after(o, 'LINK: c1 | s1\nLINK: c2 | s1', 3 * MIN)
  const view = sessionView({ ...emptySession(), ledger: { ...EMPTY, overview } }, 4 * MIN, 0, NO_HOLDS)
  const opened = foldAllOn(view, 'overview', { statusUnfolded: [], collapsed: [] }, null)

  expect(opened).toEqual({ statusUnfolded: [MORE_OPEN_ID], collapses: [] })
  expect(foldAllOn(view, 'overview', { statusUnfolded: opened.statusUnfolded, collapsed: [] }, null)).toEqual({
    statusUnfolded: [],
    collapses: [{ id: 's1', isCollapsed: true }],
  })
})
