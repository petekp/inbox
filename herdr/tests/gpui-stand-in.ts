import { mock } from 'bun:test'

import { SESSION_LABEL } from '../../core/remote/herdr-labels'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { UiEvent } from '../../core/view/ui-controller-types'
import type { Session } from '../../types'
import { keepRead } from '../src/entry-reads'
import { REMOTE_APP_HOME } from '../src/machine'
import { demoEnvelopeText } from './fixtures'
import { HostTasks } from './host-tasks'

type ReadFile = Extract<ReadSession, { is: 'read' }>
type Handler = (event: unknown, cx: StandInContext) => void

export type Painted = {
  id: string | null
  label: string | null
  isDisabled: boolean
  hasHover: boolean
  click: Handler | null
  keyDown: Handler | null
  /** What a pointer moving or a wheel scrolling over the node runs. */
  pointer: Handler | null
  wheel: Handler | null
  field: StandInField | null
  parent: Painted | null
  kids: Painted[]
  flow: 'row' | 'column'
  text: string | null
  style: Partial<
    Record<Side | 'h' | 'maxH' | 'maxW' | 'minW' | 'w' | 'gap' | 'line' | 'top' | 'bottom' | 'left', number>
  > & {
    isGrowing?: boolean
    opacity?: number
    isTruncated?: boolean
    isBaseline?: boolean
    isSemibold?: boolean
    isAbsolute?: boolean
    isClipped?: boolean
    isFilled?: boolean
    isCentered?: boolean
    isWrapping?: boolean
  }
  springs: Set<string>
  transitions: Map<string, number>
  delays: Map<string, number>
  easeIns: Set<string>
  onSize: ((size: { width: number; height: number }, cx: unknown) => void) | null
  scroll: StandInScroll | null
}

type Side = 'pt' | 'pb' | 'pl' | 'pr' | 'mt' | 'mb' | 'ml'
const SIDES: Record<string, Side[]> = {
  pt: ['pt'],
  pb: ['pb'],
  py: ['pt', 'pb'],
  pl: ['pl'],
  pr: ['pr'],
  px: ['pl', 'pr'],
  p: ['pt', 'pb', 'pl', 'pr'],
  mt: ['mt'],
  mb: ['mb'],
  my: ['mt', 'mb'],
  ml: ['ml'],
  mx: ['ml'],
}

let isRendering = false
const refuseWhileRendering = () => {
  if (isRendering) throw new Error('FocusHandle.focus() cannot run during render or layout')
}
const rendered = <T>(draw: () => T): T => {
  isRendering = true
  try {
    return draw()
  } finally {
    isRendering = false
  }
}

class StandInField {
  text: string
  handlers = new Map<string, (event: unknown, cx: unknown) => void>()
  constructor(options?: { value?: string }) {
    this.text = options?.value ?? ''
  }
  typeIn(text: string) {
    this.text = text
    this.handlers.get('change')?.(undefined, standInContext())
  }
  focus() {
    refuseWhileRendering()
    keys = this
  }
  release() {
    if (keys === this) keys = null
    return true
  }
  value() {
    return this.text
  }
  set_value(text: string) {
    this.text = text
  }
  set_auto_grow(_least: number, _most: number) {}
  submit(keys: { shift?: boolean } = {}) {
    this.handlers.get('submit')?.(keys, standInContext())
  }
  on(event: string, handler: (event: unknown, cx: unknown) => void) {
    this.handlers.set(event, handler)
    return true
  }
}

export class StandInScroll {
  scrolledTo: number[] = []
  y = 0
  viewport = 0
  content = 0
  offset() {
    return { x: 0, y: this.y }
  }
  viewport_size() {
    return { width: 0, height: this.viewport }
  }
  content_size() {
    return { width: 0, height: Math.max(this.content, this.viewport) }
  }
  scroll_to_item(index: number) {
    this.scrolledTo.push(index)
    if (index === 0) this.y = 0
  }
  release() {
    return true
  }
}

let keys: 'panel' | StandInField | null = null
let zoom = 1
export const setZoom = (to: number) => {
  zoom = to
}
let focusedTerminal = 't1'
export const focusTerminal = (address: string) => {
  focusedTerminal = address
}

type ExtraTerminal = {
  address: string
  parent?: string | null
  labels: Record<string, string>
  program: { name: string; shell: boolean }
  state?: string
  report?: { app: string } | null
}
let extraTerminals: ExtraTerminal[] = []
export const setExtraTerminals = (next: ExtraTerminal[]) => {
  extraTerminals = next
}
type StandInPane = { pane: string; tab: string; terminal: string | null; mod?: string }
const firstPanes = (): StandInPane[] => [
  { pane: 'p-inbox', tab: 'tab1', terminal: null },
  { pane: 'p-agent', tab: 'tab1', terminal: 't1' },
  { pane: 'p-shell', tab: 'tab1', terminal: 't2' },
]
export const copyPlace = {
  props: { pane: 'p-inbox' } as unknown,
  panes: firstPanes(),
  shellLabels: {} as Record<string, string>,
  shared: new Map<string, unknown>(),
  agentTitle: null as string | null,
  agentSession: 's1',
  isReadHeld: false,
}
export const typeIn = (state: unknown, text: string) => (state as StandInField).typeIn(text)
export const fieldOf = (value: string): StandInField => new StandInField({ value })
export const keysHolder = () => keys
export const giveKeysElsewhere = () => {
  keys = null
}

type StandInContext = ReturnType<typeof standInContext>

let tasks = new HostTasks()
export const hostTasks = () => tasks

function standInContext() {
  const cx = {
    notifies: 0,
    isStopped: false,
    notify() {
      cx.notifies += 1
    },
    stop_propagation() {
      cx.isStopped = true
    },
    focus_handle: () => ({
      focus() {
        refuseWhileRendering()
        keys = 'panel'
      },
      is_focused: () => keys === 'panel',
    }),
    spawn: (run: (cx: unknown) => unknown) => tasks.spawn(cx, run),
    sleep: (ms?: number) => tasks.sleep(ms),
    timer: { every: () => tasks.every(), after: (ms: number, fn: (cx: unknown) => void) => tasks.after(cx, ms, fn) },
    write_to_clipboard() {},
  }

  return cx
}

const NODE = Symbol('painted')
const SINGLE_USE = 'element was already added to a parent; elements are single-use values'

function element(field: StandInField | null = null, flow: Painted['flow'] = 'column'): unknown {
  const node: Painted = {
    id: null,
    label: null,
    isDisabled: false,
    hasHover: false,
    click: null,
    keyDown: null,
    pointer: null,
    wheel: null,
    field,
    parent: null,
    kids: [],
    flow,
    text: null,
    style: {},
    springs: new Set(),
    transitions: new Map(),
    delays: new Map(),
    easeIns: new Set(),
    onSize: null,
    scroll: null,
  }
  const adopt = (kid: unknown) => {
    if (typeof kid === 'string') node.text = (node.text ?? '') + kid
    const painted = nodeOf(kid)
    if (painted === null) return
    if (painted.parent !== null) throw new Error(SINGLE_USE)
    painted.parent = node
    node.kids.push(painted)
  }
  const proxy: unknown = new Proxy(
    {},
    {
      has: (_target, key) => key === NODE,
      get(_target, key) {
        if (key === NODE) return node
        if (typeof key !== 'string' || key === 'then') return undefined

        return (...args: unknown[]) => {
          if (node.parent !== null) throw new Error(SINGLE_USE)
          const [first, second] = args
          if (key === 'when') return first ? (second as (e: unknown) => unknown)(proxy) : proxy
          if (key === 'child') adopt(first)
          if (key === 'children') (first as unknown[]).forEach(adopt)
          if (key === 'id') node.id = String(first)
          if (key === 'track_scroll') node.scroll = first as StandInScroll
          if (key === 'accessibility_label') node.label = String(first)
          if (key === 'disabled') node.isDisabled = Boolean(first)
          if (key === 'hover') node.hasHover = true
          if (key === 'on_click') node.click = first as Handler
          if (key === 'on_key_down') node.keyDown = first as Handler
          if (key === 'on_mouse_move') node.pointer = first as Handler
          if (key === 'on_scroll_wheel') node.wheel = first as Handler
          for (const side of SIDES[key] ?? []) node.style[side] = first as number
          if (key === 'h' || key === 'w' || key === 'gap' || key === 'top' || key === 'bottom' || key === 'left')
            node.style[key] = first as number
          if (key === 'opacity') node.style.opacity = first as number
          if (key === 'max_w' && typeof first === 'number') node.style.maxW = first
          if (key === 'min_w' && typeof first === 'number') node.style.minW = first
          if (key === 'flex_1') node.style.isGrowing = true
          if (key === 'max_h') node.style.maxH = first as number
          if (key === 'overflow_hidden') node.style.isClipped = true
          if (key === 'line_height') node.style.line = parseFloat(String(first))
          if (key === 'truncate') node.style.isTruncated = true
          if (key === 'items_baseline') node.style.isBaseline = true
          if (key === 'font_semibold') node.style.isSemibold = true
          if (key === 'absolute') node.style.isAbsolute = true
          if (key === 'bg') node.style.isFilled = true
          if (key === 'justify_center') node.style.isCentered = true
          if (key === 'flex_wrap') node.style.isWrapping = true
          if (key === 'spring') node.springs.add(String(first))
          if (key === 'transition') node.transitions.set(String(first), (second as { duration: number }).duration)
          if (key === 'transition') node.delays.set(String(first), (second as { delay?: number }).delay ?? 0)
          if (key === 'transition' && (second as { easing?: string }).easing === 'ease-in')
            node.easeIns.add(String(first))
          if (key === 'transition' && (second as { easing?: string }).easing !== 'ease-in')
            node.easeIns.delete(String(first))
          if (key === 'on_size_change') node.onSize = first as Painted['onSize']

          return proxy
        }
      },
    },
  )

  return proxy
}

const nodeOf = (e: unknown): Painted | null =>
  typeof e === 'object' && e !== null && NODE in e ? (e as Record<typeof NODE, Painted>)[NODE] : null

export const columnOf = (kids: unknown[], lineHeight: string): Painted =>
  nodeOf(
    (element() as { line_height: (h: string) => { children: (k: unknown[]) => unknown } })
      .line_height(lineHeight)
      .children(kids),
  )!

export const allOf = (root: Painted): Painted[] => [root, ...root.kids.flatMap(allOf)]

type Size = { width: number; height: number }

type SizeReport = { node: Painted; size: Size }

export class SizeReports {
  private last = new Map<string, Size>()
  private waiting: (SizeReport & { at: number })[] = []

  constructor(private lagMs = 0) {}

  report(sizes: SizeReport[], drawn: Painted[], cx: unknown, now = 0) {
    this.waiting.push(...sizes.map(s => ({ ...s, at: now + this.lagMs })))
    const due = this.waiting.filter(r => r.at <= now)
    this.waiting = this.waiting.filter(r => r.at > now)
    const drawnIds = new Set(drawn.flatMap(n => (n.id === null ? [] : [n.id])))
    for (const id of this.last.keys()) if (!drawnIds.has(id)) this.last.delete(id)
    for (const { node, size } of due) {
      const was = node.id === null ? undefined : this.last.get(node.id)
      if (was?.width === size.width && was?.height === size.height) continue
      if (node.id !== null) this.last.set(node.id, size)
      node.onSize?.(size, cx as never)
    }
  }
}

const motionOf = (n: Painted): string[] => [...n.transitions.keys(), ...n.springs].sort()

const AT_NO_SIZE = ', at no size'

const drawsNothing = (n: Painted): boolean =>
  (n.style.h === 0 && !motionOf(n).includes('height')) || (n.style.w === 0 && !motionOf(n).includes('width'))

function drawnBy(n: Painted): string {
  let anchor: Painted | null = n.parent
  while (anchor && anchor.id === null) anchor = anchor.parent
  const textOf = (k: Painted): string => (k.text ?? '') + k.kids.map(textOf).join('')
  const what = n.style.isAbsolute ? `a stroke at x ${n.style.left ?? 0}` : `"${textOf(n)}"`

  return `${what} in ${anchor?.id ?? 'the root'}, moving ${motionOf(n).join(' and ')}`
}

export type MotionIds = { drawn: Map<string, string>; clearAt: Map<string, number> }

export function checkMotionIds(root: Painted, last: MotionIds | null, now: number): MotionIds {
  const moving = allOf(root).filter(n => motionOf(n).length > 0)
  const unnamed = moving.find(n => n.id === null)
  if (unnamed) throw new Error(`an element with no id moves ${drawnBy(unnamed)}, so gpui-kit loses its move`)
  const restarts = moving.filter(n => motionOf(n).some(m => m !== 'left'))
  const drawn = new Map(restarts.map(n => [n.id ?? '', drawnBy(n) + (drawsNothing(n) ? AT_NO_SIZE : '')]))
  const isFadeOnly = (n: Painted) =>
    n.style.isAbsolute === true || motionOf(n).every(m => m === 'opacity' || m === 'left')
  const clearAt = new Map(
    restarts
      .filter(n => n.style.opacity === 0 && isFadeOnly(n))
      .map(n => [
        n.id ?? '',
        last?.clearAt.get(n.id ?? '') ?? now + (n.delays.get('opacity') ?? 0) + (n.transitions.get('opacity') ?? 0),
      ]),
  )
  if (last === null) return { drawn, clearAt }
  const placeOf = (what: string) => (what.endsWith(AT_NO_SIZE) ? what.slice(0, -AT_NO_SIZE.length) : what)
  const countOf = (all: Map<string, string>, what: string, except = '') =>
    [...all].filter(([id, w]) => id !== except && placeOf(w) === what).length
  const isOnly = (id: string, what: string) => countOf(drawn, what, id) === 1 && countOf(last.drawn, what) === 1
  const isEmptied = (id: string) => (drawn.get(id) ?? AT_NO_SIZE).endsWith(AT_NO_SIZE)
  const isFadedOut = (id: string) => (last.clearAt.get(id) ?? Infinity) <= now
  const gone = [...last.drawn].filter(
    ([id, what]) => !what.endsWith(AT_NO_SIZE) && !isFadedOut(id) && isEmptied(id) && isOnly(id, what),
  )
  for (const [was, what] of gone) {
    const to = [...drawn].find(([id, w]) => placeOf(w) === what && !last.drawn.has(id))?.[0]
    if (to !== undefined) throw new Error(`${was} became ${to} while it drew ${what}, so gpui-kit restarts its move`)
  }

  return { drawn, clearAt }
}

type HostCall = { on?: string | null }
export const writtenFiles: { path: string; text: string; on: string }[] = []
export const sessionFiles = new Map<string, string>()
export const wokenTerminals: string[] = []
const fileAt = (path: string, on: string | null | undefined) => sessionFiles.get(`${on ?? 'here'} ${path}`)
export const takenFiles = new Set<string>()

const pathBuilder: Record<string, () => unknown> = new Proxy({}, { get: () => () => pathBuilder })

export const appModules = {
  'gpui-kit': {
    View: class {},
    div: () => element(),
    PathBuilder: { fill: () => pathBuilder, stroke: () => pathBuilder },
    Background: { linear_gradient: () => ({}) },
  },
  'gpui-base': {
    h_flex: () => element(null, 'row'),
    v_flex: () => element(),
    Textarea: { new: (state: StandInField) => element(state) },
    TextareaState: { new: (options?: { value?: string }) => new StandInField(options) },
    Scrollbar: { vertical: () => element() },
    ScrollHandle: { new: () => new StandInScroll() },
  },
  herdr: {
    appHome: () => '/app',
    home: () => '/home',
    props: () => copyPlace.props,
    panes: () => [
      ...copyPlace.panes,
      ...extraTerminals.map((t, i) => ({ pane: `p-extra-${i}`, tab: 'tab1', terminal: t.address })),
    ],
    shared: (key: string) => copyPlace.shared.get(key),
    setShared: (key: string, value: unknown) => (copyPlace.shared.set(key, value), null),
    focused: () => ({ tab: 'tab1', terminal: focusedTerminal }),
    spaces: () => [{ active: true, tabs: [{ id: 'tab1', active: true, zoomed: false }] }],
    window: () => ({ active: true }),
    terminals: () => [
      ...extraTerminals,
      {
        address: 't1',
        title: copyPlace.agentTitle,
        labels: { [SESSION_LABEL]: copyPlace.agentSession },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      { address: 't2', labels: copyPlace.shellLabels, program: { name: 'zsh', shell: true } },
    ],
    theme: () => new Proxy({}, { get: () => '#808080' }),
    settings: () => ({ zoom }),
    readTextFile: (path: string, options?: HostCall) =>
      tasks.call(async () =>
        fileAt(path, options?.on) !== undefined
          ? fileAt(path, options?.on)
          : path.endsWith('s1.json')
            ? copyPlace.isReadHeld
              ? new Promise<never>(() => {})
              : demoEnvelopeText()
            : takenFiles.has(path)
              ? null
              : '',
      ),
    writeTextFile: (path: string, text: string) =>
      tasks.call(async () => (writtenFiles.push({ path, text, on: 'here' }), null)),
    watchFolder: () => tasks.call(() => new Promise(() => {})),
    exec: (command: string, args: readonly string[], options?: HostCall) =>
      tasks.call(async () => {
        const [path = '', last = ''] = [args.at(-2), args.at(-1)]
        if (command === 'sh' && last.startsWith('{')) writtenFiles.push({ path, text: last, on: options?.on ?? 'here' })
        if (last === REMOTE_APP_HOME.at(-1)) return { code: 0, stdout: fileAt('home', options?.on) ?? '', stderr: '' }
        if (command === 'cksum')
          return { code: 0, stdout: `${Bun.hash(fileAt(last, options?.on) ?? '')} 1 ${last}`, stderr: '' }
        const isTakenCheck = command === 'test' && args[0] === '-e' && takenFiles.has(args[1] ?? '')
        const opened = command === 'sh' && args[2] === 'sh' ? `file\n${args[3]}\nend` : ''
        return { code: isTakenCheck ? 1 : 0, stdout: opened, stderr: '' }
      }),
    hc: (args: readonly string[]) =>
      tasks.call(async () => (args[0] === 'label' && wokenTerminals.push(args[1] ?? ''), null)),
    run() {},
  },
}

export const standInWindow = { paint_path: () => element(), viewport_size: () => ({ width: 1600, height: 1000 }) }

Object.assign(globalThis, { window: standInWindow })
for (const [name, exports] of Object.entries(appModules)) mock.module(name, () => exports)

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

type InboxClass = typeof import('../src/main').default

export async function openPanel(built?: InboxClass) {
  const Inbox = built ?? (await import('../src/main')).default
  keys = null
  focusedTerminal = 't1'
  extraTerminals = []
  tasks = new HostTasks()
  sessionFiles.clear()
  Object.assign(copyPlace, {
    props: { pane: 'p-inbox' },
    panes: firstPanes(),
    shellLabels: {},
    shared: new Map(),
    agentTitle: null,
    isReadHeld: false,
  })
  const panel = new Inbox()
  const cx = standInContext()
  panel.init(undefined, cx as never)
  rendered(() => panel.render(cx as never))
  await settle()
  let motionIds: MotionIds | null = null
  const paint = () => {
    const root = nodeOf(rendered(() => panel.render(cx as never))) as Painted
    motionIds = checkMotionIds(root, motionIds, Date.now())

    return root
  }
  const PLAIN_CLICK = {
    click_count: 1,
    modifiers: { shift: false, control: false, alt: false, platform: false, function: false },
  }
  const click = (target: Painted, modifiers: Partial<typeof PLAIN_CLICK.modifiers> = {}) => {
    cx.isStopped = false
    const event = { ...PLAIN_CLICK, modifiers: { ...PLAIN_CLICK.modifiers, ...modifiers } }
    for (let at: Painted | null = target; at !== null && !cx.isStopped; at = at.parent) {
      at.field?.focus()
      at.click?.(event, cx)
    }
  }

  const press = (key: string) => {
    const root = paint()
    allOf(root)
      .find(n => n.keyDown !== null)
      ?.keyDown?.({ keystroke: key }, cx)
  }

  const sizeReports = new SizeReports()
  const measure = (size: (node: Painted) => { width: number; height: number }, root = paint()) => {
    const drawn = allOf(root)
    sizeReports.report(
      drawn.filter(n => n.onSize).map(node => ({ node, size: size(node) })),
      drawn,
      cx,
    )
  }

  const publish = (session: Session, also: Partial<ReadFile> = {}) => {
    const { page } = panel
    const { entry, readSession } = page
    if (entry === null || readSession === null) throw new Error('the panel read no session')
    return keepRead(entry, { ...readSession, session, ...also }, cx, panel.readHooks(cx as never))
  }

  const run = (events: UiEvent[]) => panel.page.apply(events, cx as never)

  return { panel, paint, click, press, settle, measure, publish, run, cx }
}
