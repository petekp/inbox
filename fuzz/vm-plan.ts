import { writeFileSync } from 'node:fs'
import type { Case, Ev } from './case'
import { runHerdr } from './look-herdr'
import { SEEDS } from './seeds'

const USAGE = 'usage: bun fuzz/vm-plan.ts (--seed <name> | --case <case.json>) --out <plan.json>'

/**
 * One event of a case, at its time from the case's first event. The guest runs the host's and agent's events, and the
 * driver on the VM's host sends the person's as clicks or keys. `target` names what the fuzz's own run pressed.
 */
type PlanStep = { at: number; i: number; ev: Ev; by: 'host' | 'person'; target: string }

export type Plan = { name: string; case: Case; steps: PlanStep[]; endsAt: number }

const isPerson = (e: Ev) => e.is === 'key' || e.is === 'click' || e.is === 'type'

async function planOf(name: string, c: Case): Promise<Plan> {
  if (c.look !== 'herdr') throw new Error(`${name} is a case for the ${c.look} look, not Herdr`)
  const run = await runHerdr(c)
  const steps: PlanStep[] = []
  let endsAt = 0
  for (const [i, ev] of c.events.entries()) {
    const at = run.eventAt[i]
    if (at === undefined) throw new Error(`${name} stopped before event ${i}: ${run.error?.message ?? 'no error'}`)
    endsAt = Math.max(endsAt, at + (ev.is === 'wait' || ev.is === 'browse' ? ev.ms : 0))
    if (ev.is === 'wait') continue
    steps.push({ at, i, ev, by: isPerson(ev) ? 'person' : 'host', target: run.notes[i] ?? '' })
  }

  return { name, case: c, steps, endsAt }
}

async function main() {
  const argv = Bun.argv.slice(2)
  const get = (flag: string) => {
    const i = argv.indexOf(`--${flag}`)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const out = get('out')
  const seed = get('seed')
  const path = get('case')
  if (!out || (seed === undefined) === (path === undefined)) throw new Error(USAGE)
  const found = seed === undefined ? null : SEEDS.find(s => s.name === seed)
  if (seed !== undefined && !found) throw new Error(`no seed is named "${seed}"`)
  const c = found ? found.case : ((await Bun.file(path ?? '').json()) as Case)
  const plan = await planOf(found?.name ?? path ?? '', c)
  writeFileSync(out, JSON.stringify(plan, null, 2))
  for (const s of plan.steps)
    console.log(`${String(s.at).padStart(6)} ms  ${s.by.padEnd(6)}  ${JSON.stringify(s.ev).slice(0, 90)}  ${s.target}`)
}

if (import.meta.main) await main()
