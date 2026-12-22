import { expect } from 'bun:test'

import { SESSION_LABEL } from '../../core/remote/herdr-labels'
import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import type { Item, Session } from '../../types'
import type { PaneScope } from '../src/scope'
import { allOf, elements, openPanel, setExtraTerminals, writtenFiles } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

export const SHARES_PAINTED = [0, 0.25, 0.5, 0.75, 0.95, 1]
const SESSION = 'herdr:local:s1'
export const PAGES: { name: string; scope: PaneScope; idOf: (row: string) => string }[] = [
  { name: "a session's page", scope: { kind: 'follow' }, idOf: row => row },
  { name: 'the All page', scope: { kind: 'all' }, idOf: row => `scoped:${SESSION}/${row}` },
  { name: 'a Group page', scope: { kind: 'fleet', rootKey: SESSION }, idOf: row => `scoped:${SESSION}/${row}` },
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
  const session = panel.panel.page.readSession?.session
  if (!session) throw new Error('the panel read no session')

  return session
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

export async function openOn(scope: PaneScope): Promise<Panel> {
  const panel = await openPanel()
  const child = { [SESSION_LABEL]: 's-child', 'fleet.parent': 't1', 'fleet.role': 'coordinator' }
  if (scope.kind !== 'follow') setExtraTerminals([agentAt('t4', child)])
  panel.panel.scopes.setScope(scope, panel.cx as never)
  panel.paint()
  await panel.settle()

  return panel
}
