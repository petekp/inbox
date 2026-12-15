import { sessionKeyOf, type SessionSummary } from '../core/domain/session-tree'
import type { LocalProviderFiles } from '../core/remote/local-provider'

export function memoryFiles(live: ReadonlySet<number>): {
  files: LocalProviderFiles
  data: Map<string, string>
  writes: number
} {
  const data = new Map<string, string>()
  const state = { writes: 0 }
  const files: LocalProviderFiles = {
    list: async folder => {
      const prefix = `${folder}/`
      return [...data.keys()].filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length))
    },
    read: async path => data.get(path) ?? null,
    write: async (path, text) => {
      state.writes++
      data.set(path, text)
    },
    move: async (from, to) => {
      const val = data.get(from)
      if (val === undefined) throw new Error(`missing ${from}`)
      data.set(to, val)
      data.delete(from)
    },
    moveNoReplace: async (from, to) => {
      const val = data.get(from)
      if (val === undefined) throw new Error(`missing ${from}`)
      if (data.has(to)) return false
      data.set(to, val)
      data.delete(from)
      return true
    },
    remove: async path => {
      data.delete(path)
    },
    livePids: async pids => new Set(pids.filter(p => live.has(p))),
  }
  return {
    files,
    data,
    get writes() {
      return state.writes
    },
  }
}

export function sampleSummary(sessionId: string, pid: number, writtenAt = 1_000): SessionSummary {
  return {
    format: 1,
    sessionKey: sessionKeyOf('local', 'host-a', sessionId),
    sessionId,
    provider: 'local',
    client: 'claude-code',
    host: 'host-a',
    name: sessionId,
    project: '/repo/app',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'idle',
    writtenAt,
    pid,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    counts: { needsYou: 0, findings: 0, prs: 0 },
    asks: [],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: [] },
  }
}
