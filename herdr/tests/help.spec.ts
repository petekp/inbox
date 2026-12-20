import { expect, test } from 'bun:test'

import type { SessionKey } from '../../core/domain/session-tree'
import type { Block } from '../src/blocks'
import { helpBlocks, scopeHelpOf } from '../src/draw-help'
import type { FooterSummary } from '../src/scope'

const ROOT = 'root' as SessionKey
const CHILD = 'child' as SessionKey

const footerOf = (over: Partial<FooterSummary>): FooterSummary => ({
  mode: 'plain',
  ancestors: [],
  showSessionTab: false,
  sessionAsks: 0,
  isSessionActive: false,
  groupRootKey: null,
  groupTitle: null,
  groupAsks: 0,
  isGroupActive: false,
  showAllTab: false,
  allAsks: 0,
  isAllActive: false,
  elsewhereAsks: 0,
  exitAllLabel: null,
  isDefaultGroup: false,
  ...over,
})

const sessionLines = (blocks: Block[]) => {
  const start = blocks.findIndex(b => b.id === 'help sessions')
  const end = blocks.findIndex(b => b.id === 'help indicators')
  if (start < 0) return []
  return blocks.slice(start + 1, end).map(b => (b.kind === 'status' ? `${b.name}: ${b.does}` : b.id))
}

test("Help says what Group, This session and All show on a supervisor's own Group page", () => {
  const footer = footerOf({ groupRootKey: ROOT, isGroupActive: true, isDefaultGroup: true, showAllTab: true })
  expect(sessionLines(helpBlocks(null, scopeHelpOf(footer, ROOT)))).toEqual([
    'Group: The asks of every session under this one',
    "This session: This session's own tabs",
    'All: Adds the sessions outside the group',
  ])
})

test("Help names the Session tab a delegate's pane shows beside its coordinator's Group", () => {
  const footer = footerOf({ groupRootKey: ROOT, isGroupActive: true, showSessionTab: true })
  expect(sessionLines(helpBlocks(null, scopeHelpOf(footer, CHILD)))).toEqual([
    'Group: The asks of every session under this one',
    "Session: This session's own tabs",
  ])
})

test('Help leaves out the tabs the pane does not show', () => {
  expect(sessionLines(helpBlocks(null, scopeHelpOf(footerOf({ showAllTab: true }), null)))).toEqual([
    'All: The asks of every session',
  ])
  const lone = helpBlocks(null, scopeHelpOf(footerOf({}), CHILD))
  expect(lone.some(b => b.id === 'help sessions')).toBe(false)
})
