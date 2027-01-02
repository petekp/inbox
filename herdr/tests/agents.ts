import { expect, setSystemTime } from 'bun:test'

import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { emptySession } from '../../core/view/session-files'
import { PRESS_GUARD_MS, SETTLED_MS } from '../../core/view/timing'
import type { Finding } from '../../types'
import { CONTROLS_COPY } from '../../core/view/row-controls'
import { isOpenRow } from '../src/blocks'
import { reasonsId } from '../src/control-lines'
import type { ScopedList } from '../src/scoped-list'
import { NOW, demoEnvelopeText } from './fixtures'
import {
  allOf,
  copyPlace,
  focusTerminal,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  wokenTerminals,
  writtenFiles,
} from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

export type Panel = Awaited<ReturnType<typeof openPanel>>

const RUNNING = { name: 'Claude Code', shell: false }
export const AT_SHELL = { name: 'zsh', shell: true }
export const LEAD = { address: 't8', id: 's-lead', on: 'here', home: '/app' }
export const HERE = { address: 't1', id: 's1', on: 'here', home: '/app' }
export const SAME_ID = { address: 'box-2/t1', id: 's1', on: 'box-2', home: '/remote' }
export const WORKER = { address: 't7', id: 's-worker', on: 'here', home: '/app' }
export type Agent = typeof HERE

export const keyOf = (a: Agent) => `herdr:${a.on === 'here' ? 'local' : a.on}:${a.id}`
export const pathOf = (a: Agent) => `${a.on} ${a.home}/inbox/sessions/${a.id}.json`
export const folderOf = (a: Agent) => `${a.on} ${a.home}/inbox/presses/${a.id}`
const repoOf = (a: Agent) => `demo/${a.address.replace('/', '-')}`
export const projectId = (a: Agent) => `project ${repoOf(a)}`
export const placeOf = (a: Agent) => ({ folder: a.home, branch: null, repo: repoOf(a) })
export function fileOf(a: Agent, writtenAt: number): string {
  const file = JSON.parse(
    demoEnvelopeText({
      sessionId: a.id,
      terminal: a.address.replace(/^.*\//, ''),
      writtenAt,
      remoteActions: REMOTE_ACTIONS,
    }),
  )
  const { ledger } = file.session
  const findings = ledger.findings.map((f: Finding) => ({ ...f, path: `${a.id}/${f.path ?? f.id}` }))
  return JSON.stringify({
    ...file,
    session: { ...file.session, place: placeOf(a), ledger: { ...ledger, findings } },
  })
}

export const terminalOf = (a: Agent, program = RUNNING) => ({
  address: a.address,
  labels: {
    [SESSION_LABEL]: a.id,
    [HOME_LABEL]: a.home,
    'inbox.title': a.address,
    'fleet.role': 'coordinator',
    ...(a === LEAD ? {} : { 'fleet.parent': keyOf(LEAD) }),
  },
  program,
  state: 'live',
  report: { app: 'claude-code' },
})

let clock = NOW
export const now = () => clock
export const later = (ms: number) => setSystemTime(new Date((clock += ms)))

export async function openedOn(at: Agent, open: () => Promise<Panel> = openPanel): Promise<Panel> {
  const panel = await open()
  for (const a of [LEAD, HERE, SAME_ID, WORKER]) sessionFiles.set(pathOf(a), fileOf(a, clock))
  setExtraTerminals([LEAD, SAME_ID, WORKER].map(a => terminalOf(a)))
  await goTo(panel, at)
  return panel
}

export async function goTo(panel: Panel, at: Agent) {
  focusTerminal(at.address)
  panel.paint()
  await panel.settle()
  paintUntil(panel, () => panel.panel.drawn.terminal === at.address)
}

export async function changedWhileHidden(panel: Panel, change: () => void | Promise<void>, beforeReads = () => {}) {
  const lookAtTab = () => panel.panel.checkTab(panel.panel.steps.contextOf(panel.cx as never))
  copyPlace.isZoomed = true
  lookAtTab()
  later(1_000)
  lookAtTab()
  later(20_000)
  await change()
  copyPlace.isZoomed = false
  lookAtTab()
  beforeReads()
  panel.paint()
  await panel.settle()
  return panel.paint()
}

export async function reread(panel: Panel) {
  const cx = panel.panel.steps.contextOf(panel.cx as never)
  await panel.panel.scopes.provider.refresh(panel.cx, true, now(), panel.panel.readHooks(cx))
  await panel.settle()
}

export const quietFileOf = (a: Agent) =>
  JSON.stringify({ ...JSON.parse(fileOf(a, clock)), session: { ...emptySession(), place: placeOf(a) } })

export async function writeAsks(panel: Panel, a: Agent, hasAsks: boolean) {
  sessionFiles.set(pathOf(a), hasAsks ? fileOf(a, clock) : quietFileOf(a))
  await reread(panel)
}

export async function withStepNoRowNames(panel: Panel, a: Agent, name: string) {
  const file = JSON.parse(fileOf(a, clock))
  const { milestones } = file.session.ledger.overview
  milestones.push({ ...milestones.at(-1), id: 'm-extra', name })
  sessionFiles.set(pathOf(a), JSON.stringify(file))
  await reread(panel)
}

export function found(root: Painted, id: string): Painted {
  const node = allOf(root).find(n => n.id === id)
  if (node === undefined) throw new Error(`${id} is not drawn`)
  return node
}

export const pageBoxes = (root: Painted) => allOf(root).filter(n => /^page \d+$/.test(n.id ?? ''))

export function activePage(root: Painted): Painted {
  const pages = pageBoxes(root).filter(n => !n.kids.some(k => k.id === 'leaving cover'))
  const [page] = pages
  if (!page || pages.length !== 1) throw new Error(`Expected one active page, found ${pages.length}`)
  return page
}

export function paintUntil(panel: Panel, ready: () => boolean): Painted {
  let root = panel.paint()
  for (let draws = 0; !ready() && draws < 50; draws++) root = panel.drawAsked()
  if (!ready()) throw new Error('Herdr never drew the requested frame')
  return root
}

export function paintUpdate(panel: Panel): Painted {
  const { steps } = panel.panel
  const before = steps.onScreen
  return paintUntil(panel, () => steps.onScreen !== before && !steps.isBehind())
}

export function paintPage(panel: Panel): Painted {
  return activePage(paintUntil(panel, () => !panel.panel.steps.isBehind()))
}

export function openHelp(panel: Panel) {
  panel.click(found(paintPage(panel), 'help'))
  const help = paintPage(panel)
  expect(panel.panel.pages.isHelpShown).toBe(true)
  return help
}

export function closeHelp(panel: Panel) {
  const help = paintPage(panel)
  expect(panel.panel.pages.isHelpShown).toBe(true)
  panel.click(found(help, 'back'))
  const page = paintPage(panel)
  expect(panel.panel.pages.isHelpShown).toBe(false)
  return page
}

export function waitForLock(panel: Panel, pass: (ms: number) => void): void {
  paintPage(panel)
  while (Date.now() < (panel.panel.drawn.lock?.until ?? 0)) {
    pass(PRESS_GUARD_MS)
    paintPage(panel)
  }
}

const isDrawn = (panel: Panel, id: string) => allOf(paintPage(panel)).some(n => n.id === id)

function showOnAll(panel: Panel, row: string) {
  for (const { kind, id } of [...panel.panel.blocks]) {
    if (isDrawn(panel, row)) return
    if (kind !== 'fold' || !id.startsWith('more ')) continue
    panel.click(found(paintPage(panel), `fold press ${id}`))
    later(PRESS_GUARD_MS + 1)
  }
}

export function showEveryOther(panel: Panel) {
  const rowIds = panel.panel.blocks.flatMap(b => (b.kind === 'row' ? [b.id] : []))
  const { lists } = panel.panel.scopes as unknown as { lists: ScopedList[] }
  const isListed = (id: string) => id.startsWith('scoped:')
  const withReasons = (ids: string[]) => ids.flatMap(id => [id, reasonsId(id)])
  for (const list of lists) for (const id of withReasons(rowIds.filter(isListed))) list.optionsShown.add(id)
  const own = withReasons(rowIds.filter(id => !isListed(id)))
  panel.run(own.map(id => ({ type: 'show-options', id, isShown: true })))
}

export const isNamed = (shown: string | null | undefined, label: string) =>
  shown === label || (label === 'Explain' && shown === CONTROLS_COPY.explainMore)

export function showOthers(panel: Panel, row: () => Painted, label: string) {
  const drawn = allOf(row())
  const others = drawn.find(n => n.label === CONTROLS_COPY.more)
  if (others && !drawn.some(n => isNamed(n.label, label))) panel.click(others)
}

export function buttonOf(panel: Panel, row: string, label: string): Painted {
  if (panel.panel.pages.top.is === 'all') showOnAll(panel, row)
  else if (!isDrawn(panel, row)) toTab(panel, 'needsYou')
  const target = found(paintPage(panel), row)
  const isOpen = panel.panel.blocks.some(b => `row ${b.id}` === row && b.kind === 'row' && isOpenRow(b))
  if (!isOpen && !allOf(target).some(n => n.label === label)) panel.click(target)
  later(PRESS_GUARD_MS + 1)
  waitForLock(panel, later)
  showOthers(panel, () => found(paintPage(panel), row), label)
  const button = allOf(found(paintPage(panel), row)).find(n => isNamed(n.label, label))
  if (button === undefined) throw new Error(`${label} is not drawn on ${row}`)
  return button
}

export const toTab = (panel: Panel, tab: 'overview' | 'needsYou' | 'findings' | 'prs') =>
  panel.click(found(paintPage(panel), `tab ${tab}`))

export function toAll(panel: Panel) {
  let root = paintPage(panel)
  while (panel.panel.pages.top.is !== 'all' || panel.panel.pages.isHelpShown) {
    const depth = panel.panel.pages.bar.above.length
    panel.click(found(root, 'back'))
    root = paintPage(panel)
    if (panel.panel.pages.bar.above.length >= depth) throw new Error('Back did not move up the page path')
  }
}

export function visitAllAgain(panel: Panel) {
  panel.panel.scopes.all.isOpening = true
  panel.paint()
}

export function bringNewRows(panel: Panel) {
  panel.click(found(panel.paint(), 'button all-new-rows'))
  panel.paint()
}

export function nameOn(root: Painted, a: Agent): Painted {
  const key = keyOf(a)
  const ids = [
    `press ${projectId(a)}`,
    `press project ${key}`,
    `press scoped-node ${key}`,
    `open scoped-node ${key}`,
    `open scoped-group-root:${key}`,
  ]
  const name = allOf(activePage(root)).find(n => n.click !== null && ids.includes(n.id ?? ''))
  if (name === undefined) throw new Error(`the name of ${a.address} is not drawn as a press`)
  return name
}

const ASK = 'd11'

export function selectAsk(panel: Panel, a: Agent) {
  panel.paint()
  if (panel.panel.page.ui.tab !== 'needsYou') toTab(panel, 'needsYou')
  panel.paint()
  const row = scopedRow(a, ASK)
  const isSelected = panel.panel.blocks.some(b => b.kind === 'row' && b.isSelected && `row ${b.id}` === row)
  if (!isSelected) panel.click(found(paintPage(panel), row))
  panel.paint()
}

export function openFromAsk(panel: Panel, a: Agent) {
  selectAsk(panel, a)
  panel.press('enter')
  panel.drawAsked()
}

export function openByName(panel: Panel, a: Agent) {
  panel.paint()
  const { top } = panel.panel.pages
  if (top.is === 'session' && top.key === keyOf(LEAD)) openFromAsk(panel, a)
  else panel.click(nameOn(panel.paint(), a))
  paintPage(panel)
  expect(panel.panel.pages.top).toEqual({ is: 'session', key: keyOf(a) })
}

export function writtenPresses() {
  return writtenFiles.flatMap(({ on, path, text }) => {
    const inPressFolder = path.includes('/inbox/presses/')
    const read = pressFile(text)
    if (!read.ok) {
      if (!inPressFolder) return []
      throw new Error(`Invalid press file at ${path}: ${read.reason}`)
    }
    if (!isPressFile(read.file)) return []
    if (!inPressFolder) throw new Error(`Press written outside its folder: ${path}`)
    return [{ on, path, file: read.file }]
  })
}

export const pressesSent = () =>
  writtenPresses().map(({ on, path, file: { press } }) => ({
    folder: `${on} ${path.slice(0, path.lastIndexOf('/'))}`,
    row: 'id' in press ? press.id : null,
  }))

export const sentOnlyTo = (a: Agent, row: string) => {
  expect(pressesSent()).toEqual([{ folder: folderOf(a), row }])
  expect(wokenTerminals).toEqual([a.address])
}

export const pageRow = (row: string) => `row ${row}`
export const scopedRow = (a: Agent, row: string) => `row scoped:${keyOf(a)}/${row}`

export function startedAfresh() {
  clock = NOW
  later(SETTLED_MS)
  writtenFiles.length = 0
  wokenTerminals.length = 0
}
