import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { pressFolder, publishedSessionPath } from '../core/remote/herdr'
import { publishedText, startHerdrFile, startedFile } from '../core/remote/herdr-app'
import { pressFile } from '../core/remote/herdr-press-file'
import { wakeAfterSettle } from '../core/runtime/host-press'
import { SETTLED_MS } from '../core/view/timing'
import { isAgentEv, runAgent } from './agent'
import { fuzzHost } from './host'
import type { Plan } from './vm-plan'

const USAGE =
  'usage: node vm-guest.mjs <plan.json> --session <id> --terminal <id> --shots <folder> [--home <app home>] [--lead ms] [--rest ms] [--every ms] [--from-press <event index>]'

/** How long after a press's settle window a host wakes to send what the press held, as `look-herdr.ts` waits. */
const WAKE_AFTER_MS = SETTLED_MS + 250
const PRESS_POLL_MS = 3
/** How long `--from-press` waits for its press before it times the rest from GO. */
const PRESS_WAIT_MS = 5000
/**
 * How long before its due time a press file can count as the anchor's. The panel writes files of its own, such as a
 * report that it shows the Status, so an earlier file is not the press.
 */
const ANCHOR_EARLY_MS = 100
const HERDR = '/Applications/Herdr.app/Contents/MacOS/Herdr'

type Logged = { t: number; what: string; detail?: unknown }

function argsOf(argv: string[]) {
  const get = (flag: string) => {
    const i = argv.indexOf(`--${flag}`)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const [planPath] = argv
  const session = get('session')
  const terminal = get('terminal')
  const shots = get('shots')
  if (!planPath || !session || !terminal || !shots) throw new Error(USAGE)
  const fromPress = get('from-press')

  return {
    plan: JSON.parse(readFileSync(planPath, 'utf8')) as Plan,
    session,
    terminal,
    shots,
    home: get('home') ?? `${process.env.HOME}/.config/herdr-app`,
    leadMs: Number(get('lead') ?? 600),
    restMs: Number(get('rest') ?? 2500),
    everyMs: Number(get('every') ?? 45),
    fromPress: fromPress === undefined ? null : Number(fromPress),
  }
}

/**
 * Plays a plan's host and agent events against the real Herdr app: publishes the case's session under `session`,
 * takes the look's press files after the case's `takeAfterMs`, and takes a `Herdr shot` every `everyMs`, one at a
 * time. It prints READY once the start session is published, starts its clock at the GO line on stdin, and prints DONE
 * with the log's path. Every time it logs is in ms from GO. With `--from-press`, host events after that person
 * event run at their offset from the first press file seen from shortly before that event's due time, not from GO.
 */
async function main() {
  const a = argsOf(process.argv.slice(2))
  const { plan } = a
  const c = plan.case
  mkdirSync(a.shots, { recursive: true })
  const log: Logged[] = []
  let t0 = 0
  const t = () => (t0 === 0 ? 0 : Math.round((performance.now() - t0) * 10) / 10)
  const note = (what: string, detail?: unknown) =>
    log.push({ t: t(), what, ...(detail === undefined ? {} : { detail }) })

  const host = fuzzHost(structuredClone(c.session), c.outcomes)
  const target = publishedSessionPath(a.home, a.session)
  mkdirSync(target.slice(0, target.lastIndexOf('/')), { recursive: true })
  const source = { host: 'claude-code' as const, agent: 'Claude', sessionId: a.session, terminal: a.terminal }
  const publish = () => {
    const text = publishedText({ ...source, writtenAt: Date.now() }, host.state(), line => note('publish log', line))
    writeFileSync(`${target}.tmp`, text)
    renameSync(`${target}.tmp`, target)
    note('published')
  }
  host.changed.add(publish)
  publish()

  const folder = pressFolder(a.home, a.session)
  const seen = new Map<string, number>()
  const seenAt: number[] = []
  const takePresses = async () => {
    if (!existsSync(folder)) return
    for (const name of readdirSync(folder).filter(n => n.endsWith('.json'))) {
      if (!seen.has(name)) (seen.set(name, t()), seenAt.push(t()), note('press file seen', name))
      if (c.takeAfterMs === null || t() < (seen.get(name) ?? 0) + c.takeAfterMs) continue
      const path = `${folder}/${name}`
      const text = readFileSync(path, 'utf8')
      unlinkSync(path)
      seen.set(name, Infinity)
      const read = pressFile(text)
      if (!read.ok) {
        note('press file refused', read.reason)
        continue
      }
      note('press taken', name)
      const started = startedFile(await startHerdrFile(host, read.file, a.session), outcome => {
        note('press outcome', outcome)
        if (outcome.wakesAfterSettle) setTimeout(() => void wakeAfterSettle(host), WAKE_AFTER_MS)
      })
      if (started.waiting) host.held.push(started.waiting)
    }
  }

  let isShooting = false
  let shotCount = 0
  const shoot = () => {
    if (isShooting) return
    isShooting = true
    const at = t()
    const file = `${a.shots}/${String(shotCount++).padStart(4, '0')}-${Math.round(at)}.png`
    const child = spawn(HERDR, ['shot', file], { stdio: 'ignore' })
    child.on('error', err => {
      isShooting = false
      note('shot failed', String(err))
    })
    child.on('exit', code => {
      isShooting = false
      note('shot', { file: file.slice(a.shots.length + 1), launchedAt: at, lagMs: Math.round(t() - at), code })
    })
  }

  console.log('READY')
  await new Promise<void>(resolve => {
    const lines = createInterface({ input: process.stdin })
    lines.on('line', line => {
      if (line.trim() !== 'GO') return
      t0 = performance.now()
      lines.close()
      resolve()
    })
  })
  note('go')
  const shots = setInterval(shoot, a.everyMs)
  const presses = setInterval(() => void takePresses().catch(err => note('press error', String(err))), PRESS_POLL_MS)
  shoot()

  const anchor = a.fromPress === null ? null : (plan.steps.find(s => s.i === a.fromPress) ?? null)
  const pressAt = () => (anchor === null ? undefined : seenAt.find(at => at >= a.leadMs + anchor.at - ANCHOR_EARLY_MS))
  for (const step of plan.steps.filter(s => s.by === 'host')) {
    const isAnchored = anchor !== null && step.i > anchor.i
    while (isAnchored && pressAt() === undefined && t() < a.leadMs + anchor.at + PRESS_WAIT_MS)
      await new Promise(r => setTimeout(r, 1))
    const anchoredAt = isAnchored ? pressAt() : undefined
    if (isAnchored && anchoredAt === undefined)
      note('press never seen, so this event runs on the GO clock', { i: step.i })
    if (anchor !== null && anchoredAt !== undefined) note('anchored on the press file seen', { at: anchoredAt })
    const due = anchor !== null && anchoredAt !== undefined ? anchoredAt + step.at - anchor.at : a.leadMs + step.at
    while (t() < due) await new Promise(r => setTimeout(r, Math.max(0, Math.min(due - t() - 1, 50))))
    const ev = step.ev
    note('host event', { i: step.i, due, ev: ev.is })
    if (isAgentEv(ev)) note('host event done', { i: step.i, result: await runAgent(host, ev) })
    else note('host event skipped', { i: step.i, why: `the guest does not run ${ev.is} events` })
  }
  const end = Math.max(a.leadMs + plan.endsAt, t()) + a.restMs
  while (t() < end) await new Promise(r => setTimeout(r, 20))
  clearInterval(shots)
  clearInterval(presses)
  while (isShooting) await new Promise(r => setTimeout(r, 10))
  const logPath = `${a.shots}/log.json`
  writeFileSync(logPath, JSON.stringify({ plan: plan.name, session: a.session, leadMs: a.leadMs, log }, null, 2))
  console.log(`DONE ${logPath}`)
  process.exit(0)
}

await main()
