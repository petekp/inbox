import { setSystemTime } from 'bun:test'

import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { demoSession } from '../../core/view/demo'
import type { ShownTab } from '../../core/view/tabs'
import { emptySession } from '../../core/view/session-files'
import type { Session } from '../../types'
import type { Button } from '../src/blocks'
import { reasonsId } from '../src/control-lines'
import { isNamed } from './agents'
import type { HerdrTerminalRecord } from '../src/herdr-provider'
import type { PaneContext } from '../src/paint-context'
import { placesOn } from '../src/place'
import { rowsFor, type RowsDraw } from '../src/scope-draw'
import { sessionsAt } from '../src/scope'
import { ScopeController } from '../src/scope-controller'
import { AGENT, NOW } from './fixtures'
import { NO_WAIT } from './host-tasks'
import { groupScope } from './list-on'
import { ownContext } from './own-context'

export const LEAD = 'herdr:local:lead'
export const WORKER = 'herdr:local:worker'
export const HALTED = 'herdr:local:halted'

function frozen<T>(value: T, seen = new Set<unknown>()): T {
  if (typeof value !== 'object' || value === null || seen.has(value)) return value
  seen.add(value)
  for (const part of value instanceof Map ? value.values() : Object.values(value)) frozen(part, seen)
  return Object.freeze(value)
}

export const shownBy = ({ read: _, ...shown }: RowsDraw) => shown

export const stopped = (): Session => ({
  ...emptySession(),
  stop: {
    kind: 'api-error',
    apiError: { cause: 'overloaded', text: null },
    detail: 'overloaded_error',
    resets: null,
    at: NOW - 3000,
  },
})

export async function world(isGroup: boolean) {
  setSystemTime(NOW)
  const files = new Map<string, string>()
  const publish = (id: string, session: Session, changes = {}) =>
    files.set(
      `/app/inbox/sessions/${id}.json`,
      JSON.stringify({
        ...herdrEnvelope(
          {
            host: 'claude-code',
            agent: AGENT,
            sessionId: id,
            terminal: `t-${id}`,
            writtenAt: NOW,
            remoteActions: [...REMOTE_ACTIONS],
          },
          session,
        ),
        ...changes,
      }),
    )
  publish('lead', demoSession(NOW, AGENT))
  publish('worker', demoSession(NOW, AGENT))
  publish('halted', stopped())
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const disk = { refusal: null as string | null }
  const io = {
    now: () => NOW,
    random: () => 0.25,
    write: async () => disk.refusal,
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const tasks: Promise<void>[] = []
  const cx: PaneContext = ownContext({
    notify() {},
    sleep: async () => undefined,
    spawn: body => void tasks.push(body(cx)),
    timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
  })
  const controller = new ScopeController(placesOn(calls, io, () => io))
  controller.init(false, () => true, cx)
  const terminals = new Map<string, HerdrTerminalRecord>(
    ['lead', 'worker', 'halted'].map(id => [
      id,
      {
        address: `t-${id}`,
        labels: {
          [SESSION_LABEL]: id,
          [HOME_LABEL]: '/app',
          'inbox.title': id,
          ...(id !== 'lead' && { 'fleet.parent': 't-lead' }),
          ...(id === 'worker' && { 'fleet.role': 'coordinator' }),
        },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ]),
  )
  const sync = () => controller.syncTerminals([...terminals.values()], true, cx, NOW)
  const read = () => controller.provider.refresh(NO_WAIT, false, NOW)
  sync()
  await read()

  const scope = isGroup ? groupScope(LEAD) : ({ kind: 'all' } as const)
  const list = isGroup ? controller.runBy(LEAD) : controller.all
  const at = {
    get now() {
      return Date.now()
    },
    set now(ms: number) {
      setSystemTime(ms)
    },
    followedKey: null as string | null,
    tab: 'needsYou' as ShownTab,
  }
  const tabRows = () => ({
    tab: at.tab,
    hasOwnRow: false,
    ownRow: null,
    hasRuns: isGroup,
    projectsUse: 'none' as const,
  })
  const sessions = () => sessionsAt(controller.provider, at.followedKey, at.now)
  const draw = () => {
    const rows = list.draw(sessions(), scope, tabRows(), at.now, false)
    frozen(rows.view)
    frozen(rows.blocks)
    list.drew(rows)
    return rows
  }
  const cut = () => list.draw(sessions(), scope, tabRows(), at.now, true)
  const inputs = () => list.inputsFor(sessions(), scope, tabRows())
  const fresh = () => rowsFor(null, inputs(), at.now)
  const buttonOn = (rowId: string, label: string): Button => {
    list.selectRow(rowId, cx)
    for (const shown of [rowId, reasonsId(rowId)]) list.optionsShown.add(shown)
    const block = draw().blocks.find(b => b.id === rowId)
    const button = block?.kind === 'row' ? block.buttons.find(b => isNamed(b.label, label)) : undefined
    if (!button) throw new Error(`expected ${label} on ${rowId}`)
    return button
  }
  const prRow = (): string => {
    const pr = draw().blocks.find(b => b.kind === 'pr' || (b.kind === 'row' && b.id.includes('/pr:')))
    if (!pr) throw new Error('expected a PR')
    return pr.id
  }
  const press = async (button: Button, hostActions = {}) => {
    list.handleButton(button, list.drawn, cx, hostActions)
    await Promise.all(tasks)
  }
  const terminal = (id: string, changes: (t: HerdrTerminalRecord) => HerdrTerminalRecord) => {
    const was = terminals.get(id)
    if (was) terminals.set(id, changes(was))
    sync()
  }

  return {
    at,
    buttonOn,
    controller,
    cut,
    cx,
    disk,
    draw,
    fresh,
    inputs,
    list,
    prRow,
    press,
    publish,
    read,
    sync,
    terminal,
    terminals,
  }
}

export type World = Awaited<ReturnType<typeof world>>
