import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Run } from '../../core/domain/gh'
import type { UpdateMode } from '../../node-host/detached-update'
import type { Activation } from '../src/activation'
import type { OnWrite } from '../src/host'
import { makeServer } from '../src/server'
import type { Handover } from '../src/server'

export const NOW = 1_800_000_000_000
export const CONV_A = 'conv-a'
export const CONV_B = 'conv-b'
export const DESKTOP = { isHost: true as const, mode: 'desktop' as const, process: '93562-start', agyPath: null }
export const CONV_META = 'antigravity.google/conversation_id'
export const ROOT_META = 'antigravity.google/root_conversation_id'

export async function makeDesktopServer(
  folders: string[],
  opts: {
    tabHtml?: string
    dir?: string
    clock0?: number
    startedAt?: number
    handover?: Handover
    onWrite?: OnWrite
    activation?: Activation
    process?: string
    notify?: (message: Record<string, unknown>) => void
    startUpdate?: (sessionId: string, mode?: UpdateMode) => void
    run?: Run
  } = {},
) {
  const dir = opts.dir ?? (await mkdtemp(join(tmpdir(), 'agy-desktop-srv-')))
  if (!opts.dir) folders.push(dir)
  let clock = opts.clock0 ?? NOW
  const timers: { at: number; delay: number; fn: () => void }[] = []
  let scheduled = Promise.withResolvers<void>()
  async function whenScheduled(delays: number[], count = 1) {
    while (timers.filter(timer => delays.includes(timer.delay)).length < count) await scheduled.promise
  }
  const repeated: { ms: number; fn: () => void }[] = []
  let onHeard: ((id: string) => void) | null = null
  const activation = { ...DESKTOP, ...(opts.process ? { process: opts.process } : {}) }
  const server = makeServer({
    ...(opts.onWrite ? { onWrite: opts.onWrite } : {}),
    dir,
    now: () => clock,
    run: opts.run ?? (async () => ({ code: 1, stdout: '', stderr: '' })),
    home: dir,
    comparePage: join(dir, 'compare-page.html'),
    after: (ms, fn) => {
      const entry = { at: clock + ms, delay: ms, fn }
      timers.push(entry)
      scheduled.resolve()
      scheduled = Promise.withResolvers<void>()
      return () => {
        const i = timers.indexOf(entry)
        if (i !== -1) timers.splice(i, 1)
      }
    },
    version: '0.10.1',
    agyPid: 93562,
    activation: async () => opts.activation ?? activation,
    hcs: ['hc'],
    every: (ms, fn) => {
      repeated.push({ ms, fn })
      return () => undefined
    },
    ...(opts.startUpdate ? { startUpdate: opts.startUpdate } : {}),
    followDesktopSaves: heard => {
      onHeard = heard
      return () => {
        onHeard = null
      }
    },
    tabHtml: opts.tabHtml ?? '<html><head></head><body>ok</body></html>',
    startedAt: opts.startedAt ?? clock,
    ...(opts.handover ? { handover: opts.handover } : {}),
    about: () => ({ serverBuild: 'abc123def456' }),
    ...(opts.notify ? { notify: opts.notify } : {}),
    log: () => undefined,
  })
  await server.ready

  const call = (method: string, params?: Record<string, unknown>, id = 1) =>
    server({ jsonrpc: '2.0', id, method, params })
  const tool = (name: string, args: Record<string, unknown>, meta: Record<string, unknown>) =>
    call('tools/call', { name, arguments: args, _meta: meta })

  return {
    dir,
    server,
    call,
    tool,
    whenScheduled,
    advance: (ms: number) => {
      clock += ms
    },
    repeat: async (ms: number) => {
      for (const each of repeated) if (each.ms === ms) each.fn()
      await Bun.sleep(30)
    },
    fireDue: async () => {
      const due = timers.filter(t => t.at <= clock)
      for (const t of due) {
        const i = timers.indexOf(t)
        if (i !== -1) timers.splice(i, 1)
        t.fn()
      }
      await new Promise(r => setTimeout(r, 20))
    },
    hear: async (id: string, written?: Promise<void>) => {
      if (!onHeard) throw new Error('No desktop save watcher')
      onHeard(id)
      await (written ?? Bun.sleep(30))
    },
    clock: () => clock,
  }
}
