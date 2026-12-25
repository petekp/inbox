import { expect, test } from 'bun:test'

import { PANEL_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { follow, placementOf, tabOf } from '../src/follow'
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
const inTab: Placement = { isOverlay: false }

test('a pane Herdr names gives its own tab, whichever tab has focus', () => {
  expect(tabOf({ ...inTab, pane: 'p2' }, twoPanels, 'tab2', 'tab2')).toBe('tab1')
})

test('an overlay follows the focused tab', () => {
  expect(tabOf({ isOverlay: true }, twoPanels, 'tab3', 'tab1')).toBe('tab3')
  expect(tabOf({ isOverlay: true }, twoPanels, undefined, 'tab1')).toBe('tab1')
})

test('any other look has no tab until Herdr draws it, then the tab it was drawn in, whichever tab has focus', () => {
  for (const placement of [inTab, { ...inTab, beside: 't1' }, { ...inTab, beside: 't9' }]) {
    expect(tabOf(placement, twoPanels, 'tab1', null)).toBeNull()
    expect(tabOf(placement, twoPanels, 'tab1', 'tab3')).toBe('tab3')
  }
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
