import { expect } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { FOLD_ALL_KEY } from '../../core/view/help'
import { emptySession } from '../../core/view/session-files'
import type { Item, Session } from '../../types'
import { toAll, toTab } from './agents'
import { countedMod, steps } from './counted-mod'
import { NOW } from './fixtures'
import {
  allOf,
  appModules,
  copyPlace,
  hostTasks,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  writtenFiles,
} from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { hostCall } from './host-tasks'
import { askForPage } from './whole-work'
import { finishSlide } from './page-slides'

export const SHARES_OF_PAGE = [0.25, 0.5, 0.75, 0.95]
export const SHARES_DONE = [0, ...SHARES_OF_PAGE]
const NEXT_TRY_MS = 150
const SESSION = 'herdr:local:s1'
export type PageOn = 'session' | 'all' | 'coordinator'
export const PAGES: { name: string; on: PageOn; idOf: (row: string) => string }[] = [
  { name: "a session's page", on: 'session', idOf: row => row },
  { name: 'the All page', on: 'all', idOf: row => `scoped:${SESSION}/${row}` },
  { name: "its coordinator's page", on: 'coordinator', idOf: row => `scoped:${SESSION}/${row}` },
]

export type Panel = Awaited<ReturnType<typeof openPanel>>

const triesOf = (panel: Panel) => (panel.panel.steps as unknown as { tries: { running: string | null } }).tries

function countNextStep(panel: Panel): void {
  const { page } = panel.panel.steps
  steps.count = 0
  steps.isCounting = () => panel.panel.steps.page === page && ['prepare', 'page'].includes(triesOf(panel).running ?? '')
}

export function drawn(panel: Panel, move: () => void = () => undefined): { root: Painted; count: number } {
  countNextStep(panel)
  move()
  const root = panel.paint()

  return { root, count: steps.count }
}

export function stopStep(panel: Panel, share: number, count: number, move: () => void = () => undefined): void {
  countNextStep(panel)
  steps.stopAt = Math.max(1, Math.min(count - 1, Math.floor(count * share)))
  hostCall.stopped = 0
  move()
  panel.paint()
  steps.stopAt = Infinity
  expect(hostCall.stopped).toBe(1)
}

export function pageWaitingFor(panel: Panel): void {
  const { page } = panel.panel.steps
  askForPage(panel.panel.steps)
  panel.drawOnce()
  hostTasks().runNext()
  expect(panel.panel.steps.page).not.toBe(page)
}

export function rowStopped(panel: Panel, blockId: string): { root: Painted; letDraw: () => void } {
  const { steps: pageSteps } = panel.panel
  const key = pageSteps.onScreen?.rows.find(row => row.blockId === blockId)?.key ?? ''
  const { rows } = pageSteps as unknown as { rows: Map<string, { view: { render(): unknown } }> }
  const view = rows.get(key)?.view
  if (!view) throw new Error(`${blockId} has no view`)
  const render = view.render.bind(view)
  view.render = () => appModules['gpui-kit'].div()

  return { root: panel.paint(), letDraw: () => void (view.render = render) }
}

export const drawnAgain = (panel: Panel, later: (ms: number) => void): Painted => {
  later(NEXT_TRY_MS)
  hostTasks().runWaiting(NEXT_TRY_MS)
  return panel.paint()
}

export function nodeIn(root: Painted, is: (n: Painted) => boolean, what: string): Painted {
  const found = allOf(root).find(is)
  if (!found) throw new Error(`${what} is not drawn`)

  return found
}

export const buttonIn = (root: Painted, rowId: string, label: string) =>
  nodeIn(
    nodeIn(root, n => n.id === `row ${rowId}`, rowId),
    n => n.label === label,
    `${label} on ${rowId}`,
  )

export function sessionOf(panel: Panel): Session {
  const read = panel.panel.scopes.provider.entryOf(SESSION)?.held.read
  if (read?.is !== 'read') throw new Error('the panel read no session')

  return read.session
}

export const withItem = (s: Session, id: string, change: (item: Item) => Item): Session => ({
  ...s,
  ledger: { ...s.ledger, items: s.ledger.items.map(i => (i.id === id ? change(i) : i)) },
})

export const pressesSent = () =>
  writtenFiles.flatMap(f => {
    const read = pressFile(f.text)
    return read.ok && isPressFile(read.file)
      ? [
          {
            session: f.path.split('/').at(-2),
            press: read.file.press,
            version: read.file.when?.find(w => w.kind === 'row-version')?.version,
            head: read.file.when?.find(w => w.kind === 'pr-head-sha')?.sha,
          },
        ]
      : []
  })

export const agentAt = (address: string, labels: Record<string, string>) => ({
  address,
  labels,
  program: { name: 'Claude Code', shell: false },
  state: 'live',
  report: { app: 'claude-code' },
})

export const openCounted = async (): Promise<Panel> => openPanel(await countedMod())

export async function openAsFirstShown(on: PageOn): Promise<Panel> {
  const panel = await openCounted()
  const lead = { [SESSION_LABEL]: 's-lead', [HOME_LABEL]: '/app', 'fleet.role': 'coordinator' }
  if (on === 'coordinator') {
    copyPlace.agentLabels = { 'fleet.parent': 't4' }
    const from = { host: 'claude-code' as const, agent: 'Claude', sessionId: 's-lead', terminal: 't4', writtenAt: NOW }
    sessionFiles.set('here /app/inbox/sessions/s-lead.json', JSON.stringify(herdrEnvelope(from, emptySession())))
  }
  const child = { [SESSION_LABEL]: 's-child', 'fleet.parent': 't1', 'fleet.role': 'coordinator' }
  const beside = {
    session: agentAt('t5', { [SESSION_LABEL]: 's-other' }),
    all: agentAt('t4', child),
    coordinator: agentAt('t4', lead),
  }
  setExtraTerminals([beside[on]])
  panel.paint()
  await panel.settle()
  if (on === 'all') toAll(panel)
  if (on === 'coordinator') {
    panel.click(nodeIn(panel.paint(), n => n.id === 'back', 'back'))
    toTab(panel, 'needsYou')
  }
  panel.paint()
  await panel.settle()

  return panel
}

export async function openOn(on: PageOn): Promise<Panel> {
  const panel = await openAsFirstShown(on)
  finishSlide(panel)
  if (on === 'all') {
    panel.press(FOLD_ALL_KEY, panel.paint())
    panel.paint()
    await panel.settle()
  }

  return panel
}
