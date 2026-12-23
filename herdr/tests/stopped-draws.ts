import { expect } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { emptySession } from '../../core/view/session-files'
import type { Item, Session } from '../../types'
import { toAll, toTab } from './agents'
import { NOW } from './fixtures'
import { allOf, copyPlace, elements, openPanel, sessionFiles, setExtraTerminals, writtenFiles } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

export const SHARES_PAINTED = [0, 0.25, 0.5, 0.75, 0.95, 1]
const SESSION = 'herdr:local:s1'
export type PageOn = 'session' | 'all' | 'coordinator'
export const PAGES: { name: string; on: PageOn; idOf: (row: string) => string }[] = [
  { name: "a session's page", on: 'session', idOf: row => row },
  { name: 'the All page', on: 'all', idOf: row => `scoped:${SESSION}/${row}` },
  { name: "its coordinator's page", on: 'coordinator', idOf: row => `scoped:${SESSION}/${row}` },
]

export type Panel = Awaited<ReturnType<typeof openPanel>>

export function drawn(panel: Panel): { root: Painted; count: number } {
  elements.made = 0
  const root = panel.paint()

  return { root, count: elements.made }
}

export function stopDraw(panel: Panel, share: number, count: number): void {
  elements.made = 0
  elements.stopAt = Math.min(count - 1, Math.floor(count * share))
  expect(() => panel.paint()).toThrow('interrupted')
  elements.stopAt = Infinity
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

export async function openOn(on: PageOn): Promise<Panel> {
  const panel = await openPanel()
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
