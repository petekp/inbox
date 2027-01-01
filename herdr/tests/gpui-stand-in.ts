import { mock } from 'bun:test'

import { SESSION_LABEL } from '../../core/remote/herdr-labels'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { UiEvent } from '../../core/view/ui-controller-types'
import type { Session } from '../../types'
import { hearStored } from '../src/entry-reads'
import { SessionStore } from '../src/session-store'
import { REMOTE_APP_HOME } from '../src/machine'
import { run } from './app-commands'
import { demoEnvelopeText } from './fixtures'
import { HostTasks } from './host-tasks'
import { overlayCalls, overlays } from './overlay-stand-in'
import { checkMotionIds, type MotionIds } from './motion-ids'
import type { Handler, Painted, SpringConfig } from './painted'
import { StandInScroll } from './scroll-stand-in'
import { type NestedViewClass, StandInEntity } from './stand-in-entity'
import { SizeReports } from './size-reports'
import { SIDES } from './stand-in-sides'
import { newBox, styleBox } from './stand-in-box'
import { boundTo, type KeyBinding } from './stand-in-keys'
import { askForPage } from './whole-work'

export type { Painted } from './painted'
export { StandInScroll } from './scroll-stand-in'
export { focusedByLook, peekedByLook } from './app-commands'

type ReadFile = Extract<ReadSession, { is: 'read' }>

let isRendering = false
const refuseWhileRendering = () => {
  if (isRendering) throw new Error('FocusHandle.focus() cannot run during render or layout')
}
export const rendered = <T>(draw: () => T): T => {
  isRendering = true
  try {
    return draw()
  } finally {
    isRendering = false
  }
}

export class StandInField {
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
    this.handlers.get('focus')?.(undefined, standInContext())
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
  set_selected_range(_range: { start: number; end: number }) {}
  set_auto_grow(_least: number, _most: number) {}
  submit(keys: { shift?: boolean } = {}) {
    this.handlers.get('submit')?.(keys, standInContext())
  }
  on(event: string, handler: (event: unknown, cx: unknown) => void) {
    this.handlers.set(event, handler)
    return true
  }
}

type KeyHolder = 'panel' | 'window'
type Keys = KeyHolder | StandInField | null
let keys: Keys = null
let zoom = 1
export const setZoom = (to: number) => {
  zoom = to
}
let focusedTerminal = 't1'
let focusedTab = 'tab1'
export const focusTerminal = (address: string, tab = 'tab1') => {
  focusedTerminal = address
  focusedTab = tab
}

type ExtraTerminal = {
  address: string
  parent?: string | null
  cwd?: string
  labels: Record<string, string>
  program: { name: string; shell: boolean }
  state?: string
  status?: string
  since?: number | null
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
  paneless: [] as string[],
  agentLabels: {} as Record<string, string>,
  shellLabels: {} as Record<string, string>,
  shared: new Map<string, unknown>(),
  agentTitle: null as string | null,
  agentSession: 's1',
  openError: null as string | null,
  isReadHeld: false,
  isZoomed: false,
}
export const typeIn = (state: unknown, text: string) => (state as StandInField).typeIn(text)
export const fieldOf = (value: string): StandInField => new StandInField({ value })
export const keysHolder = () => keys
export const giveKeysElsewhere = () => {
  const was = keys
  keys = null
  if (was instanceof StandInField) was.handlers.get('blur')?.(undefined, standInContext())
}

export type StandInContext = ReturnType<typeof standInContext>

let tasks = new HostTasks()
export const hostTasks = () => tasks

export function standInContext(holder: KeyHolder = 'panel') {
  const cx = {
    notifies: 0,
    isStopped: false,
    notify(view?: StandInEntity<Painted>) {
      view?.changed()
      cx.notifies += 1
    },
    stop_propagation() {
      cx.isStopped = true
    },
    focus_handle: () => ({
      focus() {
        refuseWhileRendering()
        giveKeysElsewhere()
        keys = holder
      },
      is_focused: () => keys === holder,
    }),
    spawn: (run: (cx: unknown) => unknown) => tasks.spawn(cx, run),
    sleep: (ms?: number) => tasks.sleep(ms),
    timer: {
      every: (ms: number, fn: (cx: unknown) => void) => tasks.every(cx, ms, fn),
      after: (ms: number, fn: (cx: unknown) => void) => tasks.after(cx, ms, fn),
    },
    write_to_clipboard: (text: string) => void copiedByLook.push(text),
    bindings: [] as KeyBinding[],
    bind_keys(added: readonly KeyBinding[]) {
      cx.bindings.push(...added)
    },
    new: (View: NestedViewClass, props: unknown) => {
      if (isRendering) throw new Error('cx.new cannot run during render or layout')
      return new StandInEntity<Painted>(View, props)
    },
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
    hovered: null,
    click: null,
    mouseDown: null,
    keyDown: null,
    keyContext: null,
    actions: new Map(),
    pointer: null,
    wheel: null,
    windowPointer: null,
    windowPress: null,
    field,
    parent: null,
    kids: [],
    flow,
    text: null,
    style: {},
    box: newBox(),
    springs: new Map(),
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
          styleBox(node.box, key, first)
          if (key === 'child') adopt(first)
          if (key === 'children')
            for (const kid of first as unknown[]) adopt(typeof kid === 'string' ? textEl(kid) : kid)
          if (key === 'id') node.id = String(first)
          if (key === 'track_scroll') node.scroll = first as StandInScroll
          if (key === 'accessibility_label') node.label = String(first)
          if (key === 'disabled') node.isDisabled = Boolean(first)
          if (key === 'hover') node.hasHover = true
          if (key === 'on_hover') node.hovered = first as Painted['hovered']
          if (key === 'on_click') node.click = first as Handler
          if (key === 'on_mouse_down') node.mouseDown = second as Handler
          if (key === 'on_key_down') node.keyDown = first as Handler
          if (key === 'key_context') node.keyContext = String(first)
          if (key === 'on_action') node.actions.set(String(first), second as Handler)
          if (key === 'on_mouse_move') node.pointer = first as Handler
          if (key === 'on_scroll_wheel') node.wheel = first as Handler
          if (key === 'on_window_mouse_move') node.windowPointer = first as Handler
          if (key === 'on_mouse_down_out') node.windowPress = first as Handler
          for (const side of SIDES[key] ?? []) node.style[side] = Number(first)
          if (key === 'h' || key === 'w' || key === 'gap' || key === 'top' || key === 'bottom' || key === 'left')
            node.style[key] = Number(first)
          if (key === 'opacity') node.style.opacity = Number(first)
          if (key === 'max_w' && typeof first === 'number') node.style.maxW = first
          if (key === 'min_w' && typeof first === 'number') node.style.minW = first
          if (key === 'flex_1') node.style.isGrowing = true
          if (key === 'flex_shrink') node.style.shrink = Number(first)
          if (key === 'max_h') node.style.maxH = Number(first)
          if (key === 'overflow_hidden') node.style.isClipped = true
          if (key === 'line_height') node.style.line = parseFloat(String(first))
          if (key === 'truncate') node.style.isTruncated = true
          if (key === 'items_baseline') node.style.isBaseline = true
          if (key === 'font_semibold') node.style.isSemibold = true
          if (key === 'absolute') node.style.isAbsolute = true
          if (key === 'bg') node.style.isFilled = true
          if (key === 'justify_center') node.style.isCentered = true
          if (key === 'flex_wrap') node.style.isWrapping = true
          if (key === 'spring') node.springs.set(String(first), second as SpringConfig)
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

const textEl = (text: string) => (element() as { child: (kid: string) => unknown }).child(text)

export const nodeOf = (e: unknown): Painted | null => {
  if (e instanceof StandInEntity) return e.drawn(nodeOf)
  return typeof e === 'object' && e !== null && NODE in e ? (e as Record<typeof NODE, Painted>)[NODE] : null
}

export const columnOf = (kids: unknown[], lineHeight: string): Painted =>
  nodeOf(
    (element() as { line_height: (h: string) => { children: (k: unknown[]) => unknown } })
      .line_height(lineHeight)
      .children(kids),
  )!

export const allOf = (root: Painted): Painted[] => [root, ...root.kids.flatMap(allOf)]

type HostCall = { on?: string | null }
export const writtenFiles: { path: string; text: string; on: string }[] = []
export const sessionFiles = new Map<string, string>()
export const wokenTerminals: string[] = []
export const openedByLook: string[] = []
export const copiedByLook: string[] = []
const fileAt = (path: string, on: string | null | undefined) => sessionFiles.get(`${on ?? 'here'} ${path}`)
export const takenFiles = new Set<string>()
export const folderWatches: ((files: string[]) => void)[] = []

const pathBuilder: Record<string, () => unknown> = new Proxy({}, { get: () => () => pathBuilder })

export const appModules = {
  'gpui-kit': {
    View: class {},
    div: () => element(),
    image: (path: string) => (element() as { id: (id: string) => unknown }).id(`image ${path}`),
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
      ...extraTerminals
        .filter(t => !copyPlace.paneless.includes(t.address))
        .map((t, i) => ({ pane: `p-extra-${i}`, tab: 'tab1', terminal: t.address })),
    ],
    shared: (key: string) => copyPlace.shared.get(key),
    setShared: (key: string, value: unknown) => (copyPlace.shared.set(key, value), null),
    focused: () => ({ tab: focusedTab, terminal: focusedTerminal }),
    spaces: () => [{ active: true, tabs: [{ id: 'tab1', active: focusedTab === 'tab1', zoomed: copyPlace.isZoomed }] }],
    window: () => ({ active: true }),
    ...overlayCalls,
    agents: () => extraTerminals.filter(t => t.status).map(({ address, since = null }) => ({ address, since })),
    terminals: () => [
      ...extraTerminals,
      {
        address: 't1',
        title: copyPlace.agentTitle,
        labels: { [SESSION_LABEL]: copyPlace.agentSession, ...copyPlace.agentLabels },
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
    watchFolder: () => tasks.call(() => new Promise(resolve => folderWatches.push(resolve))),
    exec: (command: string, args: readonly string[], options?: HostCall) =>
      tasks.call(async () => {
        const [path = '', last = ''] = [args.at(-2), args.at(-1)]
        if (command === 'open' && copyPlace.openError !== null)
          return { code: 1, stdout: '', stderr: copyPlace.openError }
        if (command === 'open') openedByLook.push(last)
        if (command === 'sh' && (last.startsWith('{') || path.includes('/inbox/presses/')))
          writtenFiles.push({ path, text: last, on: options?.on ?? 'here' })
        if (last === REMOTE_APP_HOME.at(-1)) return { code: 0, stdout: fileAt('home', options?.on) ?? '', stderr: '' }
        if (command === 'cksum')
          return { code: 0, stdout: `${Bun.hash(fileAt(last, options?.on) ?? '')} 1 ${last}`, stderr: '' }
        const isTakenCheck = command === 'test' && args[0] === '-e' && takenFiles.has(args[1] ?? '')
        return { code: isTakenCheck ? 1 : 0, stdout: args[2] === 'sh' ? `file\n${args[3]}\nend` : '', stderr: '' }
      }),
    hc: (args: readonly string[]) =>
      tasks.call(async () => (args[0] === 'label' && wokenTerminals.push(args[1] ?? ''), null)),
    run,
  },
}

export const standInWindow = {
  paint_path: () => (element() as { shape: () => unknown }).shape(),
  viewport_size: () => ({ width: 1600, height: 1000 }),
}

Object.assign(globalThis, { window: standInWindow })
for (const [name, exports] of Object.entries(appModules)) mock.module(name, () => exports)

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

type InboxClass = typeof import('../src/main').default

export async function openPanel(built?: InboxClass, store = new SessionStore()) {
  const Inbox = built ?? (await import('../src/main')).default
  keys = null
  focusTerminal('t1')
  extraTerminals = []
  tasks = new HostTasks()
  folderWatches.length = 0
  sessionFiles.clear()
  overlays.clear()
  Object.assign(copyPlace, {
    props: { pane: 'p-inbox' },
    panes: firstPanes(),
    paneless: [],
    agentLabels: {},
    shellLabels: {},
    shared: new Map(),
    agentTitle: null,
    openError: null,
    isReadHeld: false,
    isZoomed: false,
  })
  Inbox.store = store
  const panel = new Inbox()
  const cx = standInContext()
  panel.init(undefined, cx as never)
  rendered(() => panel.render(cx as never))
  await settle()
  let motionIds: MotionIds | null = null
  let fieldDrawn: Keys = null
  let observeDraw: ((root: Painted) => void) | undefined
  const onDraw = (observe: (root: Painted) => void) => {
    observeDraw = observe
    return () => {
      observeDraw = undefined
    }
  }
  const drawOnce = () => {
    const root = rendered(() => nodeOf(panel.render(cx as never))) as Painted
    const isKeysDrawn = allOf(root).some(n => n.field !== null && n.field === keys)
    if (!isKeysDrawn && keys !== null && keys === fieldDrawn) giveKeysElsewhere()
    fieldDrawn = isKeysDrawn ? keys : null
    observeDraw?.(root)
    return root
  }
  const drawAsked = () => {
    const root = drawOnce()
    tasks.runNext()
    return root
  }
  const paint = () => {
    if (panel.steps) askForPage(panel.steps)
    drawAsked()
    const root = drawAsked()
    motionIds = checkMotionIds(root, motionIds, Date.now())

    return root
  }
  const PLAIN_CLICK = {
    click_count: 1,
    modifiers: { shift: false, control: false, alt: false, platform: false, function: false },
  }
  const click = (target: Painted, modifiers: Partial<typeof PLAIN_CLICK.modifiers> = {}, clickCount = 1) => {
    const event = { click_count: clickCount, modifiers: { ...PLAIN_CLICK.modifiers, ...modifiers } }
    const reached = mouseDown(target, clickCount)
    cx.isStopped = false
    for (let at: Painted | null = target; at !== null && !cx.isStopped; at = at.parent) {
      at.field?.focus()
      at.click?.(event, cx)
      if (at === reached) break
    }
    drawAsked()
  }
  /** The last node a mouse down on `target` reaches, above which no node tints or clicks. */
  const mouseDown = (target: Painted, clickCount = 1): Painted => {
    const event = { ...PLAIN_CLICK, click_count: clickCount }
    cx.isStopped = false
    let at = target
    at.mouseDown?.(event, cx)
    while (!cx.isStopped && at.parent !== null) {
      at = at.parent
      at.mouseDown?.(event, cx)
    }

    return at
  }

  const press = (key: string, root = paint()) => {
    const bound = boundTo(key, cx.bindings, allOf(root))
    if (bound) return bound({}, cx)
    allOf(root)
      .find(n => n.keyDown !== null)
      ?.keyDown?.({ keystroke: key, key_char: key.length === 1 ? key : undefined }, cx)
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

  const publish = async (session: Session, also: Partial<ReadFile> = {}) => {
    const entry = panel.scopes.provider.entryOf(`herdr:local:${copyPlace.agentSession}`)
    const read = entry?.held.read
    if (!entry || read?.is !== 'read') throw new Error('no session read')
    const { stored } = entry
    const got = { ...read, session, published: session, ...also }
    await stored.endRead(
      stored.startRead(),
      got,
      cx,
      () => null,
      () => true,
    )
    return hearStored(entry, cx, panel.readHooks(cx as never))
  }

  const run = (events: UiEvent[]) => panel.page.apply(events, panel.steps.contextOf(cx as never))

  return { panel, paint, onDraw, drawOnce, drawAsked, mouseDown, click, press, settle, measure, publish, run, cx }
}
