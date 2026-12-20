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

const { allOf, columnOf } = await import('./gpui-stand-in')
const { paintOf } = await import('./frame-paint')
const { blockEl } = await import('../src/paint-blocks')
const { Heights } = await import('../src/heights')
const { HeldFades } = await import('../src/held-fades')
const { BoxAims } = await import('../src/box-aims')
const { CONTROL_GAP, HELP_COLUMN, LINE_HEIGHT, helpNameKey } = await import('../src/paint-theme')

const supervisorHelp = () =>
  helpBlocks(
    null,
    scopeHelpOf(footerOf({ groupRootKey: ROOT, isGroupActive: true, isDefaultGroup: true, showAllTab: true }), ROOT),
  )

const paintHelp = (widths: Record<string, number>) => {
  const heights = new Heights()
  for (const [id, width] of Object.entries(widths))
    heights.measure(helpNameKey(id), { width, height: LINE_HEIGHT }, 1, true)
  const paint = paintOf(new Map(), heights, () => true, 1_000_000, new Map(), 400, new HeldFades(), new BoxAims())
  const blocks = supervisorHelp()
  return allOf(
    columnOf(
      blocks.map(b => blockEl(b, paint)),
      '20px',
    ),
  )
}

const columnWidthOf = (nodes: ReturnType<typeof paintHelp>, id: string) => {
  const name = nodes.find(n => n.id === helpNameKey(id))
  if (!name?.parent) throw new Error(`Help drew no name for ${id}`)
  return name.parent.style.w
}

test('the Sessions column fits its widest name and the usual gap, and Keys keep their column', () => {
  const widths = { 'scope Group': 46, 'scope This session': 86, 'scope All': 18 }
  const nodes = paintHelp(widths)
  for (const id of Object.keys(widths)) expect(columnWidthOf(nodes, id)).toBe(86 + CONTROL_GAP)
  const keyColumn = nodes.find(n => n.text === 'esc')?.parent
  expect(keyColumn?.style.w).toBe(HELP_COLUMN)
})

test('the Sessions words wait unseen until every name in the column has measured', () => {
  const words = (nodes: ReturnType<typeof paintHelp>) =>
    nodes.find(n => n.text === "This session's own tabs")?.style.opacity
  expect(words(paintHelp({ 'scope Group': 46, 'scope This session': 86 }))).toBe(0)
  expect(words(paintHelp({ 'scope Group': 46, 'scope This session': 86, 'scope All': 18 }))).toBeUndefined()
})
