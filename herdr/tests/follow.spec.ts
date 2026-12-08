import { expect, test } from 'bun:test'

import { PANEL_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { follow, placementOf, tabOf } from '../src/follow'
import type { Placement, Where } from '../src/follow'

const claude = { name: 'Claude Code', shell: false }
const zsh = { name: 'zsh', shell: true }

const where = (focused: Where['focused']): Where => ({
  focused,
  panes: [
    { tab: 'tab1', terminal: 't1' },
    { tab: 'tab1', terminal: 't2' },
    { tab: 'tab1', terminal: null },
    { tab: 'tab2', terminal: 't3' },
  ],
  terminals: [
    { address: 't1', labels: {}, program: zsh },
    { address: 't2', labels: { [SESSION_LABEL]: 's2' }, program: claude },
    { address: 't3', labels: { [SESSION_LABEL]: 's3' }, program: claude },
  ],
})

test('the focused terminal in the look’s tab is the one it follows', () => {
  expect(follow(where({ tab: 'tab1', terminal: 't2' }), 'tab1', 't1')).toEqual({
    is: 'session',
    terminal: 't2',
    sessionId: 's2',
    machine: null,
    appHome: null,
  })
})

test('while the look itself or another tab has focus, it keeps the terminal it followed last', () => {
  expect(follow(where({ tab: 'tab1', terminal: null }), 'tab1', 't2')).toMatchObject({ terminal: 't2' })
  expect(follow(where({ tab: 'tab2', terminal: 't3' }), 'tab1', 't2')).toMatchObject({ terminal: 't2' })
})

test('before anything in its tab had focus, it follows the first terminal with a session label', () => {
  expect(follow(where(null), 'tab1', null)).toMatchObject({ is: 'session', terminal: 't2' })
})

test('a terminal with no session label shows no inbox and names its program', () => {
  expect(follow(where({ tab: 'tab1', terminal: 't1' }), 'tab1', null)).toEqual({
    is: 'no-inbox',
    terminal: 't1',
    program: 'zsh',
    isCodexOnSharedDaemon: false,
  })
})

test('a labeled terminal back at its shell reads as an ended session', () => {
  const w = where({ tab: 'tab1', terminal: 't2' })
  const ended = { ...w, terminals: w.terminals.map(t => (t.address === 't2' ? { ...t, program: zsh } : t)) }
  expect(follow(ended, 'tab1', null)).toEqual({ is: 'ended', terminal: 't2' })
})

test('a terminal the look followed that left its tab gives way to one still there', () => {
  expect(follow(where(null), 'tab1', 't3')).toMatchObject({ terminal: 't2' })
})

test('a tab with no terminals follows none', () => {
  expect(follow(where(null), 'tab3', null)).toEqual({ is: 'no-terminal' })
})

test('a session label that is not a safe file name reads as no inbox', () => {
  const unsafe = where({ tab: 'tab1', terminal: 't2' })
  const terminals = unsafe.terminals.map(t => (t.address === 't2' ? { ...t, labels: { [SESSION_LABEL]: '../s2' } } : t))
  expect(follow({ ...unsafe, terminals }, 'tab1', 't1')).toMatchObject({ is: 'no-inbox', terminal: 't2' })
})

const panel = (tab: string, pane: string) => ({ pane, tab, terminal: null, mod: 'inbox' })
const shell = (tab: string, pane: string, terminal: string) => ({ pane, tab, terminal, mod: null })
const twoPanels = [
  shell('tab1', 'p1', 't1'),
  panel('tab1', 'p2'),
  shell('tab2', 'p3', 't2'),
  shell('tab3', 'p5', 't3'),
  panel('tab3', 'p4'),
]
const labelled: { address: string; labels: Record<string, string> }[] = [
  { address: 't1', labels: { [PANEL_LABEL]: 'p2' } },
  { address: 't2', labels: {} },
  { address: 't3', labels: { [PANEL_LABEL]: 'p4' } },
]
const inTabs = { isOutsideTabs: false }
const visiting = (
  placement: Placement,
  panes: Parameters<typeof tabOf>[1],
  terminals: typeof labelled,
  focus: string[],
) => {
  let tab: string | null = null
  return focus.map(focusedTab => (tab = tabOf(placement, panes, terminals, focusedTab, tab)))
}

test('a pane Herdr names gives its own tab, whichever tab has focus', () => {
  expect(tabOf({ pane: 'p2', ...inTabs }, twoPanels, [], 'tab2', null)).toBe('tab1')
})

test('a panel split beside a terminal stays in its own tab, from its start, while focus moves between tabs', () => {
  expect(visiting({ beside: 't1', ...inTabs }, twoPanels, labelled, ['tab2', 'tab1', 'tab2'])).toEqual([
    'tab1',
    'tab1',
    'tab1',
  ])
  expect(visiting({ beside: 't3', ...inTabs }, twoPanels, labelled, ['tab1', 'tab2', 'tab1'])).toEqual([
    'tab3',
    'tab3',
    'tab3',
  ])
})

test('a panel split beside a terminal the host has not labelled yet takes that terminal’s tab', () => {
  expect(tabOf({ beside: 't3', ...inTabs }, twoPanels, [], 'tab1', null)).toBe('tab3')
})

test('a look outside any tab follows the focused tab while a split panel is open', () => {
  expect(visiting({ isOutsideTabs: true }, twoPanels, labelled, ['tab3', 'tab1', 'tab2'])).toEqual([
    'tab3',
    'tab1',
    'tab2',
  ])
  expect(tabOf({ isOutsideTabs: true }, twoPanels, labelled, undefined, 'tab1')).toBe('tab1')
})

test('a panel opened with no props keeps to the one tab that holds inbox panes', () => {
  const onePanel = twoPanels.filter(p => p.pane !== 'p4')
  expect(visiting(inTabs, onePanel, [], ['tab2', 'tab3', 'tab1'])).toEqual(['tab1', 'tab1', 'tab1'])
})

test('a panel opened with no props, with panels in several tabs, follows focus until it is in a tab with a panel', () => {
  expect(visiting(inTabs, twoPanels, [], ['tab2', 'tab3', 'tab1'])).toEqual(['tab2', 'tab3', 'tab3'])
})

test('props that name a pane or the terminal a panel was split beside place the look in a tab', () => {
  const layout = () => ({ root: { children: [{ content: { mod: 'inbox' } }] } })
  expect(placementOf({ beside: 't1' }, layout)).toEqual({ pane: undefined, beside: 't1', isOutsideTabs: false })
  expect(placementOf({ pane: 'p2', terminal: 't1' }, layout)).toMatchObject({ pane: 'p2', isOutsideTabs: false })
})

test('a look with no such props is outside any tab when it is an overlay or the shown layout holds an inbox block', () => {
  const noInboxBlock = () => ({ root: { children: [{ content: { mod: 'files' } }, { content: { tab: 'active' } }] } })
  expect(placementOf(undefined, noInboxBlock).isOutsideTabs).toBe(false)
  expect(placementOf({ overlay: 'o1' }, noInboxBlock).isOutsideTabs).toBe(true)
  expect(placementOf({}, () => ({ floating: [{ id: 'inbox', content: { mod: 'inbox' } }] })).isOutsideTabs).toBe(true)
  expect(placementOf({ scope: { kind: 'all' } }, () => undefined).isOutsideTabs).toBe(false)
})
