import { mock, setSystemTime } from 'bun:test'
import { allOf, appModules, keysHolder, openPanel, typeIn } from '../herdr/tests/gpui-stand-in'
import { SESSION_LABEL } from '../core/remote/herdr-labels'
import type { Painted } from '../herdr/tests/gpui-stand-in'
import type { Block } from '../herdr/src/blocks'
import type { Step } from '../herdr/tests/frames'
import { whole } from '../herdr/tests/whole-work'
import { frameAt } from '../herdr/tests/frame-grid'
import type { SessionView } from '../core/view/session-view'
import { notesOf } from '../core/view/ui-controller'
import { holdsOf } from '../core/view/ui-controller-reply'
import type { LookUi } from '../herdr/src/draw'
import { CONTROLS_COPY } from '../core/view/row-controls'
import { type Case, type Ev, missedClick } from './case'
import { blockOfNode, isVisible, pickOf } from './herdr-nodes'
import { fuzzHost } from './host'
import { isAgentEv, runAgent } from './agent'

type File = { text: string; at: number }
const files = new Map<string, File>()
let isEnded = false
const ok = { code: 0, stdout: '', stderr: '' }

mock.module('herdr', () => ({
  ...appModules.herdr,
  readTextFile: async (path: string) => files.get(path)?.text ?? null,
  writeTextFile: async (path: string, text: string) => (files.set(path, { text, at: Date.now() }), null),
  exec: async (command: string, args: string[]) => {
    if (command !== 'mv') return ok
    const had = files.delete(args[0] ?? '')
    return had ? ok : { ...ok, code: 1 }
  },
  terminals: () => [
    isEnded
      ? { address: 't1', labels: {}, program: { name: 'zsh', shell: true } }
      : { address: 't1', labels: { [SESSION_LABEL]: 's1' }, program: { name: 'Claude Code', shell: false } },
    { address: 't2', labels: {}, program: { name: 'zsh', shell: true } },
  ],
}))

const motion = await import('../herdr/src/motion')
const { readView } = await import('../herdr/src/screen')
const { withReadShown } = await import('../herdr/src/shown-press')
const realMoveRows = motion.moveRows
let wasInput = false
let wasAnswer = false
let wasFirst = false
let wasMoved = false
let wasFetched: ReadonlySet<string> = new Set()
mock.module('../herdr/src/motion', () => ({
  ...motion,
  moveRows: (...args: Parameters<typeof realMoveRows>) => {
    wasMoved = true
    wasFirst ||= args[3]
    wasInput ||= args[4] ?? false
    wasAnswer ||= args[8] ?? false
    wasFetched = new Set([...wasFetched, ...(args[6] ?? [])])
    return realMoveRows(...args)
  },
}))
const { publishedText, startedFile, startHerdrFile } = await import('../core/remote/herdr-app')
const { wakeAfterSettle } = await import('../core/runtime/host-press')
const { SETTLED_MS } = await import('../core/view/timing')

/** How long after a press's settle window a host wakes to send what the press held, as `wakeLater` in `omp/src/host-sessions.ts` waits. */
const WAKE_AFTER_MS = SETTLED_MS + 250
const { publishedSessionPath } = await import('../core/remote/herdr')
const { pressFile } = await import('../core/remote/herdr-press-file')
const { REREAD_MS, AGE_TICK_MS } = await import('../herdr/src/status-look')
const { lookUiOf } = await import('../herdr/src/controller')
const { fetchedIds, notedRead } = await import('../herdr/src/fetched')

export const START = Date.UTC(2026, 10, 10, 12)

/** One draw of the look: when, after which event, its painted tree, its blocks, and the view and look state it drew. */
export type HerdrDraw = {
  at: number
  after: number
  root: Painted
  blocks: Block[]
  view: SessionView | null
  ui: LookUi
  isMessage: boolean
  /** The blocks a read changed in this draw, none in the host's answer to a press. */
  fetched: ReadonlySet<string>
}

/** `notes` says what each event did, such as the button a click pressed. `missed` names each labelled click that found no target. */
export type HerdrRun = {
  draws: HerdrDraw[]
  steps: Step[]
  /** The times of the draws that showed a new page, a tab, Help or session, which the view draws at rest. */
  pageAt: number[]
  /** The times of the draws that followed the person's key, click or typing. */
  inputAt: number[]
  /** Each key, click or typing, by its index in the case and the time it started. */
  inputStarts: { after: number; at: number }[]
  /** The time each event of the case acted, by its index: a wait's start, and a person's input after `INPUT_GAP_MS`. */
  eventAt: number[]
  /** The times the agent's or host's own events of the case acted, as a record or a close. */
  agentAt: number[]
  /** Each press and the host's answer to it: the draw's time, the block pressed and the press's label or key. */
  presses: Press[]
  /** The blocks a read changed in each draw that was not the host's answer to a press, by the draw's time. */
  fetchedAt: Map<number, ReadonlySet<string>>
  notes: string[]
  missed: string[]
  /** The spans the person kept the pointer moving over the list. */
  browsed: { from: number; to: number }[]
  error: { at: number; after: number; message: string } | null
}

/**
 * A press, or the host taking its press file: when it came, the index of the case's event it came in, the index of
 * the first draw after it, the block pressed and the press's label or key.
 */
export type Press = { at: number; after: number; draw: number; block: string; label: string; by: 'person' | 'host' }

type Timer = { at: number; every: number | null; fn: (cx: unknown) => void; isCancelled: boolean }

/**
 * The time between the frame a person sees and their input, so the view takes the input as a move after that frame, as
 * it always is live. Input targets that frame's tree.
 */
const INPUT_GAP_MS = 1

/** How long a person looks at what "Something else" opened before they press one of its buttons. */
const UNFOLDED_MS = 400

/** How often the pointer moves while the person uses the list. */
const BROWSE_STEP_MS = 300

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise(resolve => setTimeout(resolve, 0))
}

/** Runs a case through the Herdr look's own view, with the host applying its press files from an in-memory folder. */
export async function runHerdr(c: Case, restMs = 3000): Promise<HerdrRun> {
  files.clear()
  isEnded = false
  let clock = START
  setSystemTime(new Date(clock))
  const host = fuzzHost(structuredClone(c.session), c.outcomes)
  let isPublished = false
  const source = { host: 'claude-code' as const, agent: 'Claude', sessionId: 's1', terminal: 't1' }
  const publish = () => {
    const text = publishedText({ ...source, writtenAt: Date.now() }, host.state(), () => {})
    files.set(publishedSessionPath('/app', 's1'), { text, at: Date.now() })
    isPublished = true
  }
  host.changed.add(publish)
  publish()
  const p = await openPanel()
  const timers: Timer[] = []
  const add = (ms: number, fn: Timer['fn'], every: number | null) => {
    const t: Timer = { at: clock + Math.max(0, ms), every, fn, isCancelled: false }
    timers.push(t)
    return { cancel: () => void (t.isCancelled = true) }
  }
  const lateMs = c.lateMs ?? 0
  const { after: afterThisDraw } = p.cx.timer
  Object.assign(p.cx, {
    timer: {
      after: (ms: number, fn: Timer['fn']) => (ms === 0 ? afterThisDraw(ms, fn) : add(ms + lateMs, fn, null)),
      every: (ms: number, fn: Timer['fn']) => add(ms + lateMs, fn, ms),
    },
  })
  add(REREAD_MS, () => p.panel.page.load(p.cx as never), REREAD_MS)
  add(AGE_TICK_MS, () => p.panel.page.viewCache.prepare(p.cx as never, true), AGE_TICK_MS)
  await settle()

  const draws: HerdrDraw[] = []
  const notes: string[] = []
  const missed: string[] = []
  const steps: Step[] = []
  const pageAt: number[] = []
  const inputAt: number[] = []
  const inputStarts: HerdrRun['inputStarts'] = []
  const eventAt: number[] = []
  const agentAt: number[] = []
  const presses: Press[] = []
  const browsed: HerdrRun['browsed'] = []
  /** The block and label of each press file the look wrote, by path, so the host's answer names them. */
  const pressed = new Map<string, Pick<Press, 'block' | 'label'>>()
  const fetchedAt = new Map<number, ReadonlySet<string>>()
  let drawnRead = p.panel.page.readSession
  let after = -1
  let wasMessage = false
  /**
   * Whether a change waits for the next frame to draw it, the event it came after (a person's input if one came, else the
   * first), and whether it was a person's input. The Herdr app draws once per frame, however many reads and timers come
   * within it. A person's input first draws what is due and waits for the frame that shows it, so it acts on the screen
   * as drawn and its own draw lands in the next frame.
   */
  let isDrawDue = false
  let dueAfter = after
  let isInputDue = false
  const drawSoon = (isInput = false) => {
    if (!isDrawDue || (isInput && !isInputDue)) dueAfter = after
    isDrawDue = true
    isInputDue ||= isInput
  }
  /** Draws what is due, unless the clock moves next to `to` within the same frame. */
  const drawDue = (to = Infinity) => {
    if (!isDrawDue || frameAt(clock - START) >= to - START) return
    isDrawDue = false
    draw()
  }
  const draw = () => {
    const isWorkedOut = wasMoved
    if (isWorkedOut) record(p.drawOnce())
    record(p.paint())
  }
  const record = (root: Painted) => {
    const isInput = wasInput
    const isMessageShown = !wasMoved && !wasMessage
    wasMessage = !wasMoved
    if ((wasFirst || isMessageShown) && pageAt.at(-1) !== clock - START) pageAt.push(clock - START)
    const blocks = p.panel.blocks
    const { page } = p.panel
    const read = page.readSession
    const readNow = notedRead(p.panel, read, page.ui, clock)
    const fetched = [...(isInput ? wasFetched : whole(fetchedIds(drawnRead, readNow)))]
    drawnRead = read
    if (fetched.length > 0) fetchedAt.set(clock - START, new Set([...(fetchedAt.get(clock - START) ?? []), ...fetched]))
    const shownRead = read && withReadShown(read, page.queue.shown)
    const view = shownRead && readView(shownRead, clock, holdsOf(page.ui, clock), notesOf(page.ui), page.machine)
    const isAnswer = wasAnswer
    wasInput = false
    wasAnswer = false
    wasFirst = false
    wasMoved = false
    wasFetched = new Set()
    if (isInputDue) inputAt.push(clock - START)
    isInputDue = false
    draws.push({
      at: clock - START,
      after: dueAfter,
      root,
      blocks,
      view,
      ui: lookUiOf(page.ui, view),
      isMessage: read === null,
      fetched: new Set(fetched),
    })
    const last = steps.at(-1)
    const isSameMs = last !== undefined && last[0] === clock - START
    if (isSameMs) steps.pop()
    const kind =
      (isInput && !isAnswer) || (isSameMs && last[2] === 'input')
        ? 'input'
        : isInput || (isSameMs && last[2] === 'answer')
          ? 'answer'
          : null
    steps.push(kind ? [clock - START, blocks, kind] : [clock - START, blocks])
  }
  const reread = async () => {
    if (!isPublished) return
    isPublished = false
    p.panel.page.load(p.cx as never)
    await settle()
  }
  const takePresses = async () => {
    if (c.takeAfterMs === null) return false
    const due = [...files].filter(([path, f]) => path.includes('/presses/') && f.at + (c.takeAfterMs ?? 0) <= clock)
    for (const [path, f] of due) {
      files.delete(path)
      const read = pressFile(f.text)
      if (!read.ok) continue
      const from = pressed.get(path)
      if (from) presses.push({ ...from, at: clock - START, after, draw: draws.length, by: 'host' })
      const started = startedFile(await startHerdrFile(host, read.file, 's1'), outcome => {
        if (outcome.wakesAfterSettle) add(WAKE_AFTER_MS, () => void wakeAfterSettle(host), null)
      })
      if (started.waiting) host.held.push(started.waiting)
    }
    return due.length > 0
  }
  const nextDue = () => {
    const pressAt =
      c.takeAfterMs === null
        ? Infinity
        : Math.min(
            ...[...files].filter(([path]) => path.includes('/presses/')).map(([, f]) => f.at + (c.takeAfterMs ?? 0)),
          )
    const timerAt = Math.min(...timers.filter(t => !t.isCancelled).map(t => t.at))
    return Math.min(pressAt, timerAt)
  }
  const wait = async (ms: number) => {
    const end = clock + ms
    for (let guard = 0; guard < 400; guard++) {
      drawDue(Math.min(nextDue(), end))
      const at = nextDue()
      if (at > end) break
      clock = Math.max(clock, at)
      setSystemTime(new Date(clock))
      const fired = timers.filter(t => !t.isCancelled && t.at <= clock)
      for (const t of fired) {
        if (t.every === null) t.isCancelled = true
        else t.at = clock + t.every
        t.fn(p.cx)
      }
      await settle()
      await takePresses()
      await reread()
      drawSoon()
    }
    drawDue(end)
    clock = end
    setSystemTime(new Date(clock))
  }

  /**
   * Draws what is due, moves the clock to the frame that shows the last draw, and draws what came due on the way, which
   * that frame shows too.
   */
  const waitForShown = async () => {
    drawDue()
    const shownAt = START + frameAt(draws.at(-1)?.at ?? clock - START)
    if (shownAt <= clock) return
    await wait(shownAt - clock)
    drawDue()
  }

  /** Opens the selected row's "Something else" first when it folds the button `e` names, as a person has to. */
  const unfoldFor = async (e: Ev, i: number) => {
    if (e.is !== 'click' || e.on !== 'button' || e.label === undefined || buttonFor(e).button) return
    const { label } = e
    const row = p.panel.blocks.find(b => b.kind === 'row' && b.isSelected)
    if (row?.kind !== 'row' || !row.buttons.some(b => b.isFolded && b.label.includes(label))) return
    inputStarts.push({ after: i, at: clock - START })
    await apply({ is: 'click', on: 'button', n: 0, label: CONTROLS_COPY.more }, { block: null })
    drawSoon(true)
    await wait(UNFOLDED_MS)
    await waitForShown()
  }

  /** Waits until the button `e` presses takes presses, as a press on a locked one would try nothing. */
  const waitForUnlocked = async (e: Ev) => {
    const { lock } = p.panel.drawn
    if (lock === null || clock >= lock.until || !isOnLocked(e, lock.buttonIds)) return
    await wait(lock.until - clock)
    await waitForShown()
  }
  const isOnLocked = (e: Ev, locked: ReadonlySet<string>): boolean => {
    if (e.is === 'click' && e.on === 'button') return locked.has(buttonFor(e).button?.id?.slice('button '.length) ?? '')
    const row = p.panel.blocks.find(b => b.kind === 'row' && b.isSelected)
    if (e.is !== 'key' || row?.kind !== 'row' || p.panel.input !== null) return false
    return row.buttons.some(b => b.hotkey === e.key && locked.has(b.id))
  }

  drawSoon()
  drawDue()
  try {
    for (const [i, e] of c.events.entries()) {
      if (isPersonEv(e)) {
        await waitForShown()
        await unfoldFor(e, i)
        await waitForUnlocked(e)
      }
      after = i
      const filesBefore = new Set(files.keys())
      const outBefore = new Set(Object.keys(p.panel.page.ui.pressesOut))
      const target = { block: null as string | null }
      const startedAt = clock - START
      const drawsBefore = draws.length
      if (isPersonEv(e)) inputStarts.push({ after: i, at: startedAt })
      eventAt.push(startedAt + (isPersonEv(e) ? INPUT_GAP_MS : 0))
      if (!isPersonEv(e) && e.is !== 'wait' && e.is !== 'browse') agentAt.push(startedAt)
      notes.push((await apply(e, target)) ?? '')
      await settle()
      const outNow = Object.entries(p.panel.page.ui.pressesOut).filter(([id]) => !outBefore.has(id))
      const block = target.block ?? outNow[0]?.[1].rowId ?? null
      if (block !== null && (e.is === 'click' || e.is === 'key')) {
        const label = e.is === 'key' ? e.key : (notes.at(-1)?.match(/"(.*)"/)?.[1] ?? '')
        presses.push({ at: startedAt, after: i, draw: drawsBefore, block, label, by: 'person' })
        for (const path of files.keys())
          if (path.includes('/presses/') && !filesBefore.has(path)) pressed.set(path, { block, label })
      }
      await reread()
      drawSoon(isPersonEv(e))
    }
    after = c.events.length
    await wait(restMs)
    drawSoon()
    drawDue()
  } catch (err) {
    return {
      draws,
      steps,
      pageAt,
      inputAt,
      inputStarts,
      eventAt,
      agentAt,
      presses,
      fetchedAt,
      notes,
      missed,
      browsed,
      error: { at: clock - START, after, message: err instanceof Error ? (err.stack ?? err.message) : String(err) },
    }
  }

  return {
    draws,
    steps,
    pageAt,
    inputAt,
    inputStarts,
    eventAt,
    agentAt,
    presses,
    fetchedAt,
    notes,
    missed,
    browsed,
    error: null,
  }

  async function apply(e: Ev, target: { block: string | null }): Promise<string | void> {
    if (e.is === 'wait') return wait(e.ms)
    if (e.is === 'browse') return browse(e.ms)
    if (isAgentEv(e)) return runAgent(host, e)
    if (e.is === 'end') {
      isEnded = true
      return 'the terminal went back to its shell'
    }
    const field = keysHolder()
    const isTyping = field !== null && field !== 'panel' && field !== 'window'
    const root = draws.at(-1)?.root ?? p.paint()
    clock += INPUT_GAP_MS
    setSystemTime(new Date(clock))
    if (e.is === 'type') return isTyping ? (typeIn(field, e.text), 'typed in the open field') : 'no field is open'
    if (e.is === 'key') {
      if (isTyping && e.key === 'enter') return (field.submit(), 'submitted the open field')
      const text = e.text ?? (e.key.length === 1 ? e.key : undefined)
      if (isTyping && text !== undefined) return (typeIn(field, field.value() + text), 'typed in the open field')
      allOf(root)
        .find(n => n.keyDown !== null)
        ?.keyDown?.({ keystroke: e.key }, p.cx)
      return isTyping ? `pressed ${e.key} in the open field` : `pressed ${e.key}`
    }
    const nodes = allOf(root)
    if (e.on === 'row' || e.on === 'tab') {
      const targets = nodes.filter(n => n.id?.startsWith(e.on === 'row' ? 'row ' : 'tab ') && n.click !== null)
      const target = pickOf(targets, e)
      if (!target) return noTarget(e)
      p.click(target)
      return `clicked ${target.id}`
    }
    const { button, block } = buttonFor(e)
    if (!button) return noTarget(e)
    p.click(button)
    target.block = block
    return `clicked "${button.label}" on ${target.block ?? 'the list'}`
  }

  /** The drawn button a click names, and its block. */
  function buttonFor(e: Extract<Ev, { is: 'click' }>): { button: Painted | undefined; block: string | null } {
    const nodes = allOf(draws.at(-1)?.root ?? p.paint())
    const selected = p.panel.blocks.find(b => b.kind === 'row' && b.isSelected)
    const row = selected && nodes.find(n => n.id === `row ${selected.id}`)
    const own = row ? allOf(row).filter(n => n.click !== null && n.label !== null) : []
    const others = nodes.filter(
      n => n.id?.startsWith('button ') && n.click !== null && n.label !== null && !own.includes(n) && isVisible(n),
    )
    const button = pickOf([...own, ...others], e)
    if (!button) return { button, block: null }

    return { button, block: own.includes(button) ? (selected?.id ?? null) : blockOfNode(button) }
  }

  /** Moves the pointer over the list every `BROWSE_STEP_MS` for `ms`. */
  async function browse(ms: number): Promise<void> {
    const span = { from: clock - START, to: clock - START }
    browsed.push(span)
    for (let left = ms; left > 0; left -= BROWSE_STEP_MS) {
      const list = allOf(draws.at(-1)?.root ?? p.paint()).find(n => n.pointer !== null)
      list?.pointer?.({}, p.cx)
      drawSoon()
      await wait(Math.min(left, BROWSE_STEP_MS))
      span.to = clock - START
    }
  }

  function noTarget(e: Extract<Ev, { is: 'click' }>): string {
    if (e.label !== undefined) missed.push(missedClick(e, after))
    return `no ${e.on} to click`
  }
}

const isPersonEv = (e: Ev): boolean => e.is === 'key' || e.is === 'click' || e.is === 'type'
