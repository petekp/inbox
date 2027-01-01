import { readFile } from 'node:fs/promises'

import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import type { StartedFile } from '../../core/remote/herdr-app'
import { AWAY_CHECK_MS } from '../../node-host/away-watch'
import type { Background } from '../../node-host/background'
import type { OpenWork } from './open-work'
import type { ServerDeps } from './server'
import type { AgySessions } from './server-host'
import type { ResumedSession } from './server-resumed'
import { followTerminal } from './server-terminal'
import { withClock, withTerminalStatus } from './session'
import type { TerminalStatus } from './terminal-status'
import { readHcGet } from './terminal-status'

const CLOCK_MS = 1_000
const HC_GET_TIMEOUT_MS = 5_000

export type Running =
  | { mode: 'herdr'; sessions: AgySessions; terminal: string; hc: string | null; resumed: ResumedSession }
  | { mode: 'desktop'; sessions: AgySessions }

type InHerdr = Extract<Running, { mode: 'herdr' }>

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

/** The session the hooks last named in the tracker at `path`, or null before one ran in this agy process. */
export async function hookSession(path: string): Promise<string | null> {
  const saved: unknown = await readFile(path, 'utf8')
    .then(t => JSON.parse(t))
    .catch(() => null)
  const root = isRecord(saved) ? saved.root : null

  return typeof root === 'string' && root !== '' ? root : null
}

/** What the server follows once its process runs the host: presses, saved sessions, the clock and the terminal. */
export function serverFollowers(
  deps: ServerDeps,
  work: Background,
  open: OpenWork,
  prepare: (r: Running, id: string) => void,
) {
  const { now } = deps
  let isStopped = false
  const tracked = <T>(p: Promise<T>): Promise<T> => {
    work.track(p)
    return p
  }

  /** Applies a press file, or leaves it for the handler that took over once this one stopped. */
  const press = async (apply: () => Promise<StartedFile | null>): Promise<StartedFile | null> =>
    isStopped ? null : tracked(open.press(apply))

  /** Reads a session whose save was heard, unless this handler stopped while the save was matched to its terminal. */
  const heard = (sessions: AgySessions) => (id: string) => {
    if (!isStopped) work.track(sessions.heard(id))
  }

  const hcGet = async (hc: string, terminal: string) =>
    deps.run([hc, 'get', terminal, '--json'], { cwd: '/', timeoutMs: HC_GET_TIMEOUT_MS }).catch(() => null)

  async function findHc(terminal: string): Promise<string | null> {
    for (const hc of deps.hcs) {
      const r = await hcGet(hc, terminal)
      if (r !== null && r.code !== UNSTARTABLE_CODE) return hc
    }

    return null
  }

  async function applyStatus(r: InHerdr, status: TerminalStatus, foregroundPid: number | null): Promise<void> {
    if (status.reading.state === 'unreadable')
      deps.log(`agy ${deps.version}: terminal status not read: ${JSON.stringify(status.reading.raw)}`)
    const id = await r.resumed.current()
    if (id === null || isStopped) return
    prepare(r, id)
    const at = { now: now(), agyPid: deps.agyPid, foregroundPid }
    await r.sessions.changed(id, s => (s.endedAt === null ? withTerminalStatus(s, status, at) : s))
  }

  async function onStatus(r: InHerdr, status: TerminalStatus): Promise<void> {
    const got = r.hc === null ? null : await hcGet(r.hc, r.terminal)
    const foregroundPid = got?.code === 0 ? readHcGet(got.stdout).foregroundPid : null
    await applyStatus(r, status, foregroundPid)
  }

  let isTicking = false
  async function tick(r: InHerdr): Promise<void> {
    if (isStopped || isTicking) return
    isTicking = true
    try {
      const id = await r.resumed.current()
      if (id === null || isStopped) return
      prepare(r, id)
      const s = await r.sessions.storeOf(id, 'existing').read()
      const isClockChange = s.endedAt === null && withClock(s, now()) !== s
      if (!isStopped && isClockChange) await r.sessions.changed(id, x => (x.endedAt === null ? withClock(x, now()) : x))
    } finally {
      isTicking = false
    }
  }

  /** Starts following. Returns how to stop each. */
  function follow(r: Running): (() => void)[] {
    const { sessions } = r
    if (r.mode === 'desktop') {
      const started = [
        deps.followLocalPresses?.((id, file, record) => press(() => sessions.onLocalPress(id, file, record))),
        (deps.followDesktopSaves ?? deps.followSaves)?.(heard(sessions)),
        deps.every(AWAY_CHECK_MS, () => work.track(sessions.checkAllAway())),
      ]
      return [...started.filter(stop => stop != null), sessions.stopDeliveries]
    }
    const started = [
      deps.followHerdrPresses?.((id, file) => press(() => sessions.onHerdrFile(id, file))),
      deps.followLocalPresses?.((id, file, record) => press(() => sessions.onLocalPress(id, file, record))),
      deps.followSaves?.(heard(sessions)),
      deps.every(CLOCK_MS, () => work.track(tick(r))),
      deps.every(AWAY_CHECK_MS, () => work.track(sessions.checkAllAway())),
    ]
    work.track(r.resumed.follow())
    started.push(r.resumed.stop)
    const { spawn } = deps
    if (spawn) {
      const hcs = r.hc === null ? deps.hcs : [r.hc, ...deps.hcs.filter(hc => hc !== r.hc)]
      const startedWith = async (hc: string) => {
        r.hc = hc
        const got = await hcGet(hc, r.terminal)
        if (got?.code === 0) {
          const { status, foregroundPid } = readHcGet(got.stdout)
          await applyStatus(r, status, foregroundPid)
        }
      }
      const terminal = { spawn, hcs, terminal: r.terminal, after: deps.after, log: deps.log }
      const follower = {
        ...terminal,
        started: (hc: string) => tracked(startedWith(hc)),
        status: (s: TerminalStatus) => tracked(onStatus(r, s)),
      }
      started.push(followTerminal(follower))
    }

    return [...started.filter(stop => stop != null), sessions.stopDeliveries]
  }

  return {
    findHc,
    follow,
    stop: () => {
      isStopped = true
    },
  }
}
