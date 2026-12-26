import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { roundedFill } from '../hooks/pane/client-copy'
import Fold from '../hooks/pane/fold-client'
import Links from '../hooks/pane/links-client'
import Parent from '../hooks/pane/parent-client'
import Press from '../hooks/pane/press-client'
import Row from '../hooks/pane/row-client'
import Tabs from '../hooks/pane/tabs-client'
import Title from '../hooks/pane/title-client'

type Pointer = { type: 'down' | 'move' | 'up' | 'enter' | 'leave'; x: number; y: number; button?: 'left' }
type Module = (props: never, surface: never) => unknown

const HOVER = '#111111'
const PRESSED = '#222222'
const COLUMNS = 30

type Point = { x: number; y: number }

const CLIENTS: { name: string; module: Module; props: object; at: Point; past?: Point }[] = [
  {
    name: 'row',
    module: Row as Module,
    at: { x: 8, y: 0 },
    props: {
      markCells: 2,
      sideCells: 4,
      before: '',
      title: 'Ship the build',
      titleColor: null,
      after: '',
      isAfterUnder: false,
      note: '',
      side: '',
      padY: 0,
      charsPerCell: 1,
      fallbackColumns: COLUMNS,
      colors: {
        muted: null,
        after: null,
        afterHover: null,
        side: null,
        hover: HOVER,
        hoverText: null,
        pressed: PRESSED,
      },
    },
  },
  {
    name: 'open title',
    module: Title as Module,
    at: { x: 3, y: 0 },
    props: {
      title: 'Ship the build',
      titleColor: null,
      after: '',
      isAfterUnder: false,
      pad: 1,
      fill: roundedFill(1),
      colors: { muted: null, pressed: PRESSED, pressedText: null },
    },
  },
  {
    name: 'fold',
    module: Fold as Module,
    at: { x: 3, y: 0 },
    past: { x: 12, y: 0 },
    props: {
      markCells: 2,
      units: [[{ text: '3 done', color: null }]],
      isUnfolded: false,
      chevron: '›',
      padY: 0,
      labelCells: 8,
      pad: 1,
      fill: roundedFill(1),
      frameInsetCells: 0,
      colors: { rest: null, text: null, hoverText: null, pressed: PRESSED },
    },
  },
  {
    name: 'Status parent',
    module: Parent as Module,
    at: { x: 3, y: 0 },
    props: {
      parts: [{ text: 'Release', tone: 'plain', bold: true }],
      pad: 1,
      fill: roundedFill(1),
      colors: { muted: null, faint: null, needsYou: null, hoverText: null, pressed: PRESSED },
    },
  },
  {
    name: 'Undo',
    module: Press as Module,
    at: { x: 2, y: 0 },
    props: { pressKey: 'undo-i1', hover: HOVER, pressed: PRESSED },
  },
  {
    name: 'follow-up links',
    module: Links as Module,
    at: { x: 2, y: 0 },
    past: { x: 24, y: 0 },
    props: {
      links: [
        { key: 'explain', label: 'Explain', width: 7 },
        { key: 'dismiss', label: 'Dismiss', width: 7 },
      ],
      gap: 4,
      pad: 1,
      fill: roundedFill(1),
      slack: 0,
      fallbackColumns: COLUMNS,
      isGuarded: false,
      colors: { muted: null, hover: HOVER, pressed: PRESSED },
    },
  },
  {
    name: 'tabs',
    module: Tabs as Module,
    at: { x: 9, y: 0 },
    props: {
      tabs: [
        { id: 'overview', label: 'Status', badge: null, badgeColor: null, width: 8 },
        { id: 'needsYou', label: 'Asks', badge: null, badgeColor: null, width: 8 },
      ],
      shown: 'overview',
      isHelpShown: false,
      help: { label: '?', width: 3 },
      gap: 1,
      isEachFramed: true,
      columns: COLUMNS,
      colors: { tab: HOVER, raised: '#333333', raisedText: null, muted: null, pressed: PRESSED },
    },
  },
]

function mount(module: Module, props: object) {
  const posts: unknown[] = []
  let listener: (e: Pointer) => void = () => undefined
  let drawn: unknown
  const element = (p: object) => p
  const surface = {
    state: undefined as unknown,
    columns: COLUMNS,
    rows: 1,
    elements: { Box: element, Text: element },
    setState: (next: unknown) => {
      surface.state = next
    },
    onPointer: (fn: (e: Pointer) => void) => {
      listener = fn
      return () => undefined
    },
    post: (data: unknown) => {
      posts.push(data)
    },
  }
  const draw = () => {
    drawn = module({ ...props, isOverCopy: false } as never, surface as never)
  }
  draw()
  const send = (e: Pointer) => {
    listener(e)
    draw()
  }
  const presses = () => posts.filter(p => !(p as { isPointer?: boolean }).isPointer)
  const isHeld = () => JSON.stringify(drawn).includes(PRESSED)
  const heldBoxes = () => boxesFilled(drawn, PRESSED)

  return { send, presses, isHeld, heldBoxes }
}

type DrawnBox = { backgroundColor?: unknown; borderStyle?: unknown; children?: unknown }

function boxesFilled(tree: unknown, color: string): DrawnBox[] {
  if (Array.isArray(tree)) return tree.flatMap(t => boxesFilled(t, color))
  if (tree === null || typeof tree !== 'object') return []
  const box = tree as DrawnBox
  return [...(box.backgroundColor === color ? [box] : []), ...boxesFilled(box.children, color)]
}

const OFF = { x: COLUMNS + 5, y: 4 }

for (const { name, module, props, at, past } of CLIENTS) {
  test(`a ${name} press acts when the button comes up over it, and its held fill shows only while the pointer is on it`, () => {
    const c = mount(module, props)
    c.send({ type: 'down', ...at, button: 'left' })
    expect(c.presses()).toEqual([])
    expect(c.isHeld()).toBe(true)
    c.send({ type: 'move', ...OFF, button: 'left' })
    expect(c.isHeld()).toBe(false)
    c.send({ type: 'move', ...at, button: 'left' })
    expect(c.isHeld()).toBe(true)
    c.send({ type: 'up', ...at, button: 'left' })
    expect(c.presses()).toHaveLength(1)
    expect(c.isHeld()).toBe(false)
  })

  test(`a ${name}'s held fill is rounded`, () => {
    const c = mount(module, props)
    c.send({ type: 'down', ...at, button: 'left' })
    const held = c.heldBoxes()
    expect(held.length).toBeGreaterThan(0)
    for (const box of held) expect(box.borderStyle).toBe('single')
  })

  if (past)
    test(`a ${name} takes no hover or press past its pill`, () => {
      const c = mount(module, props)
      c.send({ type: 'move', ...past })
      c.send({ type: 'down', ...past, button: 'left' })
      expect(c.isHeld()).toBe(false)
      c.send({ type: 'up', ...past, button: 'left' })
      expect(c.presses()).toEqual([])
    })

  test(`a ${name} press released off it does nothing and clears its held fill`, () => {
    const c = mount(module, props)
    c.send({ type: 'down', ...at, button: 'left' })
    c.send({ type: 'move', ...OFF, button: 'left' })
    c.send({ type: 'up', ...OFF, button: 'left' })
    expect(c.presses()).toEqual([])
    expect(c.isHeld()).toBe(false)
    c.send({ type: 'move', ...at })
    expect(c.isHeld()).toBe(false)
    c.send({ type: 'up', ...at, button: 'left' })
    expect(c.presses()).toEqual([])
  })
}
