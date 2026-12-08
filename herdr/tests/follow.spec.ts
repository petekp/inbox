import { expect, test } from 'bun:test'

import { SESSION_LABEL } from '../../core/remote/herdr-labels'
import { follow, tabOf } from '../src/follow'
import type { Where } from '../src/follow'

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

const inboxPanes = [
  { pane: 'p1', tab: 'tab1', mod: null },
  { pane: 'p2', tab: 'tab1', mod: 'inbox' },
  { pane: 'p3', tab: 'tab2', mod: null },
]

test('a pane Herdr names gives its own tab, whichever tab has focus', () => {
  expect(tabOf('p2', inboxPanes, 'tab2', null)).toBe('tab1')
})

test('a panel split beside a terminal stays in its tab while another tab has focus', () => {
  expect(tabOf(undefined, inboxPanes, 'tab2', 'tab1')).toBe('tab1')
})

test('a look outside any tab follows the focused tab', () => {
  const noInboxPane = inboxPanes.filter(p => p.mod !== 'inbox')
  expect(tabOf(undefined, noInboxPane, 'tab2', 'tab1')).toBe('tab2')
  expect(tabOf(undefined, noInboxPane, undefined, 'tab1')).toBe('tab1')
})

test('a panel split beside a terminal that starts while another tab has focus stays in its own tab', () => {
  let tab: string | null = null
  for (const focusedTab of ['tab2', 'tab1', 'tab2']) {
    tab = tabOf(undefined, inboxPanes, focusedTab, tab)
    expect(tab).toBe('tab1')
  }
})

test('with inbox panels in several tabs, a look with no tab yet starts in the focused tab', () => {
  const twoPanels = [...inboxPanes, { pane: 'p4', tab: 'tab3', mod: 'inbox' }]
  expect(tabOf(undefined, twoPanels, 'tab2', null)).toBe('tab2')
  expect(tabOf(undefined, twoPanels, 'tab3', 'tab2')).toBe('tab3')
  expect(tabOf(undefined, twoPanels, 'tab1', 'tab3')).toBe('tab3')
})
