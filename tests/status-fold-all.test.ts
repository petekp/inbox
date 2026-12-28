import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { foldAllOn } from '../core/view/fold-all'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import { EMPTY } from '../core/domain/ledger'
import { after, MIN } from './status-helpers'

test('the fold-all key opens a shut fold of work, then folds it again', () => {
  const start = after(
    null,
    'GOAL: Import ready | working Copy; queued Script\nNEW: working | Dark mode | toggle drawn\nNEW: working | Logo | drawn',
    MIN,
  )
  const overview = after(start, 'SERVES: s1 | -\nSERVES: s2 | -', 2 * MIN)
  const view = sessionView({ ...emptySession(), ledger: { ...EMPTY, overview } }, 4 * MIN, 0, NO_HOLDS)
  const opened = foldAllOn(view, 'overview', { statusUnfolded: [], collapsed: [] }, null)

  expect(opened).toEqual({ statusUnfolded: ['also-running'], collapses: [] })
  expect(foldAllOn(view, 'overview', { statusUnfolded: opened.statusUnfolded, collapsed: [] }, null)).toEqual({
    statusUnfolded: [],
    collapses: [],
  })
})
