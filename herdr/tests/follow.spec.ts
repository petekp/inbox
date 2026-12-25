import { expect, test } from 'bun:test'

import { PANEL_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { besidePanesOf, follow, placementOf, tabOf } from '../src/follow'
import type { Placement, Where } from '../src/follow'
import { ownPanelLabel } from '../src/own-panel-label'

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
    agent: null,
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
const inTab: Placement = { isOverlay: false }
const visiting = (
  placement: Placement,
  terminals: typeof labelled,
  besidePanes: string[],
  focus: string[],
  panes: Parameters<typeof tabOf>[1] = twoPanels,
) => {
  let tab: string | null = null
  return focus.map(focusedTab => (tab = tabOf(placement, panes, terminals, besidePanes, focusedTab, tab, null)))
}

test('a pane Herdr names gives its own tab, whichever tab has focus', () => {
  expect(tabOf({ ...inTab, pane: 'p2' }, twoPanels, [], [], 'tab2', null, null)).toBe('tab1')
})

test('a panel split beside a terminal stays in its own tab, from its start, while focus moves between tabs', () => {
  expect(visiting({ ...inTab, beside: 't1' }, labelled, [], ['tab2', 'tab1', 'tab2'])).toEqual(['tab1', 'tab1', 'tab1'])
  expect(visiting({ ...inTab, beside: 't3' }, labelled, [], ['tab1', 'tab2', 'tab1'])).toEqual(['tab3', 'tab3', 'tab3'])
})

test('a panel split beside a terminal takes that terminal’s tab until the host labels it, or when the label names no inbox pane', () => {
  expect(tabOf({ ...inTab, beside: 't3' }, twoPanels, [], [], 'tab1', null, null)).toBe('tab3')
  const namesShell = [{ address: 't1', labels: { [PANEL_LABEL]: 'p3' } }]
  expect(tabOf({ ...inTab, beside: 't1' }, twoPanels, namesShell, [], 'tab2', null, null)).toBe('tab1')
})

test('a panel whose beside terminal is gone keeps its tab while an inbox pane is there', () => {
  const gone = { ...inTab, beside: 't9' }
  const whileFocused = (focusedTab: string) =>
    tabOf(gone, twoPanels, labelled, ['p2', 'p4'], focusedTab, 'tab1', 'tab1')
  expect(['tab1', 'tab2', 'tab3'].map(whileFocused)).toEqual(['tab1', 'tab1', 'tab1'])
})

test('a look with no props follows the focused tab while every inbox pane is listed as split beside a terminal', () => {
  expect(visiting(inTab, labelled, ['p2', 'p4'], ['tab3', 'tab1', 'tab2'])).toEqual(['tab3', 'tab1', 'tab2'])
  expect(tabOf(inTab, twoPanels, labelled, ['p2', 'p4'], undefined, 'tab1', null)).toBe('tab1')
})

test('an overlay follows the focused tab', () => {
  expect(visiting({ isOverlay: true }, labelled, [], ['tab3', 'tab1', 'tab2'])).toEqual(['tab3', 'tab1', 'tab2'])
})

test('a panel opened with no props keeps to the one tab that holds unlisted panels, also when it starts while another tab has focus', () => {
  expect(visiting(inTab, labelled, ['p4'], ['tab2', 'tab3', 'tab1'])).toEqual(['tab1', 'tab1', 'tab1'])
})

test('a panel opened with no props, with unlisted panels in several tabs, has no tab until Herdr draws it', () => {
  const inTabs = (drawnTabs: (string | null)[]) => {
    let tab: string | null = null
    return drawnTabs.map(drawnTab => (tab = tabOf(inTab, twoPanels, [], [], 'tab1', tab, drawnTab)))
  }
  expect(visiting(inTab, [], [], ['tab2', 'tab3', 'tab1'])).toEqual([null, null, null])
  expect(inTabs([null, 'tab3', 'tab3'])).toEqual([null, 'tab3', 'tab3'])
})

test('a panel opened with no props that took another panel’s tab takes its own once Herdr draws it there', () => {
  expect(tabOf(inTab, twoPanels, [], [], 'tab3', 'tab1', 'tab3')).toBe('tab3')
})

test('a panel whose beside terminal shares its address with one on another machine is in the tab Herdr draws it in', () => {
  const twoMachines = [
    { pane: 'p1', tab: 'tab1', terminal: 't1' },
    { pane: 'p2', tab: 'tab1', mod: 'inbox' },
    { pane: 'm2/p1', tab: 'm2/tab1', terminal: 'm2/t1' },
    { pane: 'm2/p2', tab: 'm2/tab1', mod: 'inbox' },
  ]
  const beside: Placement = { ...inTab, beside: 't1' }
  expect(tabOf(beside, twoMachines, labelled, [], 'm2/tab1', 'tab1', 'm2/tab1')).toBe('m2/tab1')
})

test('the list of panes split beside terminals drops closed and non-inbox panes, adds the look’s own, and says when it changed', () => {
  expect(besidePanesOf(['p2', 'p3', 'p9', 7, 'p4'], twoPanels)).toEqual({ listed: ['p2', 'p4'], isChanged: true })
  expect(besidePanesOf(['p2'], twoPanels, 'p4')).toEqual({ listed: ['p2', 'p4'], isChanged: true })
  expect(besidePanesOf(['p2', 'p4'], twoPanels, 'p4')).toEqual({ listed: ['p2', 'p4'], isChanged: false })
  expect(besidePanesOf(undefined, twoPanels)).toEqual({ listed: [], isChanged: false })
})

test('props place the look by the pane they name, the terminal a panel was split beside, or an overlay', () => {
  expect(placementOf({ beside: 't1' })).toEqual({ pane: undefined, beside: 't1', isOverlay: false })
  expect(placementOf({ pane: 'p2', terminal: 't1' })).toMatchObject({ pane: 'p2', isOverlay: false })
  expect(placementOf({ overlay: 'o1' })).toMatchObject({ isOverlay: true })
  expect(placementOf(undefined)).toEqual({ pane: undefined, beside: undefined, isOverlay: false })
})

test('a panel opened with no props names itself on the terminal it follows, until a terminal of its tab names a panel', () => {
  const noProps: Placement = { isOverlay: false }
  const panes = [
    { pane: 'p1', tab: 'tab1', terminal: 't1' },
    { pane: 'p2', tab: 'tab1', terminal: 't2' },
    { pane: 'p9', tab: 'tab1', mod: 'inbox' },
    { pane: 'p3', tab: 'tab2', terminal: 't3' },
  ]
  const unlabelled = [{ address: 't1' }, { address: 't2' }, { address: 't3' }]

  expect(ownPanelLabel(noProps, 'p9', 'tab1', panes, unlabelled, 't1')).toEqual({
    terminal: 't1',
    pair: `${PANEL_LABEL}=p9`,
  })
  const named = [{ address: 't1' }, { address: 't2', labels: { [PANEL_LABEL]: 'p9' } }]
  expect(ownPanelLabel(noProps, 'p9', 'tab1', panes, named, 't1')).toBeNull()
  const namesGone = [{ address: 't2', labels: { [PANEL_LABEL]: 'p8' } }]
  expect(ownPanelLabel(noProps, 'p9', 'tab1', panes, namesGone, 't1')).not.toBeNull()
  expect(ownPanelLabel({ beside: 't1', isOverlay: false }, 'p9', 'tab1', panes, unlabelled, 't1')).toBeNull()
  expect(ownPanelLabel({ isOverlay: true }, 'p9', 'tab1', panes, unlabelled, 't1')).toBeNull()
  expect(ownPanelLabel(noProps, undefined, 'tab1', panes, unlabelled, 't1')).toBeNull()
  expect(ownPanelLabel(noProps, 'p9', 'tab1', panes, unlabelled, 't3')).toBeNull()
})
