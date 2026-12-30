import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import type { Session } from '../../types'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  found,
  later,
  now,
  openedOn,
  pathOf,
  placeOf,
  reread,
  toTab,
} from './agents'
import { AGENT, NOW } from './fixtures'
import { allOf, sessionFiles, type Painted } from './gpui-stand-in'

export const MINUTE = 60_000
const demo = demoSession(NOW, AGENT)

type Waiting = {
  asks?: readonly string[]
  finds?: readonly string[]
  at?: number
  permission?: string
  question?: string
  hasStatus?: true
}

export function save(
  a: Agent,
  { asks = [], finds = [], at = now() - MINUTE, permission, question, hasStatus }: Waiting = {},
) {
  const base = emptySession()
  const items = demo.ledger.items.filter(i => asks.includes(i.id)).map(i => ({ ...i, at }))
  const findings = demo.ledger.findings.filter(f => finds.includes(f.id)).map(f => ({ ...f, at }))
  const session: Session = {
    ...base,
    place: placeOf(a),
    ledger: {
      ...base.ledger,
      items,
      findings,
      ...(hasStatus && demo.ledger.overview && { overview: { ...demo.ledger.overview, children: [] } }),
    },
  }
  const envelope = {
    host: 'claude-code' as const,
    agent: AGENT,
    sessionId: a.id,
    writtenAt: now(),
    remoteActions: REMOTE_ACTIONS,
    terminal: a.address.replace(/^.*\//, ''),
    ...(permission && { openDialog: 'permission' as const, openDialogText: permission }),
    ...(question && { openDialog: 'question' as const, openDialogText: question }),
  }
  sessionFiles.set(pathOf(a), JSON.stringify(herdrEnvelope(envelope, session)))
}

export async function onEmptyPage(
  waiting: [Agent, Waiting][],
  tab: 'needsYou' | 'findings' = 'needsYou',
): Promise<Panel> {
  const panel = await openedOn(HERE)
  for (const a of [HERE, LEAD, SAME_ID, WORKER]) save(a)
  for (const [a, rows] of waiting) save(a, rows)
  await reread(panel)
  toTab(panel, tab)
  settled(panel)
  return panel
}

export function settled(panel: Panel) {
  panel.paint()
  later(1_000)
  panel.paint()
}

export const shown = (panel: Panel) => {
  panel.paint()
  return panel.panel.blocks.map(b => {
    if (b.kind === 'empty') return [b.empty.title, b.empty.hint]
    if (b.kind === 'listed') return `listed ${b.name}`
    return b.kind === 'row' ? `row ${b.id}` : b.kind
  })
}
export const rowOn = (panel: Panel, id: string) => {
  const block = panel.panel.blocks.find(b => `row ${b.id}` === id)
  if (block?.kind !== 'row') throw new Error(`${id} is not drawn`)
  return block
}
export const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')
export const titleOf = (panel: Panel) => textOf(found(panel.paint(), 'page-title'))

export const labelled = (panel: Panel, label: string) => {
  const node = allOf(panel.paint()).find(n => n.label === label)
  if (!node) throw new Error(`${label} is not drawn`)
  return node
}
export const listedOn = (panel: Panel, name: string) => {
  const block = panel.panel.blocks.find(b => b.kind === 'listed' && b.name === name)
  if (block?.kind !== 'listed') throw new Error(`${name} is not listed`)
  return block
}
export const pressProject = (panel: Panel, name: string) =>
  panel.click(found(panel.paint(), `press ${listedOn(panel, name).id}`))

export const HERE_EMPTY = ['Nothing needed in this session', null]
const NAMES = ['box-2-t1', 't1', 't7', 't8']
export const listedBut = (...waiting: string[]) => NAMES.filter(n => !waiting.includes(n)).map(n => `listed ${n}`)
export const openRow = (panel: Panel, row: string) => {
  panel.click(found(panel.paint(), row))
  settled(panel)
}
