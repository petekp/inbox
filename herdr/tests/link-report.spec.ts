import { expect, setSystemTime, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { version } from '../../.claude-plugin/plugin.json'
import { linksOf, startLinkReport } from '../src/link-report'
import { ReadGate } from '../src/reads'

type Labels = Record<string, string>

const terminal = (address: string, labels: Labels | null = {}, more: object = {}) => ({
  address,
  labels,
  state: 'live',
  report: { app: 'claude-code' },
  ...more,
})
const session = (address: string, labels: Labels = {}, more: object = {}) =>
  terminal(address, { 'inbox.session': `s-${address}`, ...labels }, more)
const sub = (parent: string): Labels => ({ 'fleet.role': 'delegate', 'fleet.parent': parent })
const countsOf = (listed: ReturnType<typeof terminal>[]) =>
  linksOf(listed).map(link => [link.with, link.found, link.of])

test('the Coordinator link counts the running sessions Coordinator put under another, and those whose coordinator runs', () => {
  const coordinator = session('t1', { 'fleet.role': 'coordinator', 'fleet.domain': 'app' })
  const listed = [
    coordinator,
    session('t2', sub('t1')),
    session('t3', sub('t9'), { parent: 't1' }),
    session('t4', sub('t1'), { report: null }),
    session('t5', { ...sub('t1'), 'inbox.parent': 't1' }),
    session('m2/t2', sub('t1'), { parent: 't1' }),
    terminal('t6', sub('t1')),
    terminal('t7', null),
  ]

  expect(countsOf(listed)).toEqual([
    ['herdr', 7, 8],
    ['coordinator', 2, 3],
  ])
  expect(
    countsOf([coordinator, session('t2', { 'fleet.domain': 'app', 'fleet.task': 'x' }, { parent: 't1' })]),
  ).toEqual([
    ['herdr', 2, 2],
    ['coordinator', 0, 0],
  ])
})

test('there is no Coordinator link while no terminal has its labels, and no list from Herdr is a failed link', () => {
  expect(countsOf([session('t1')])).toEqual([['herdr', 1, 1]])
  expect(linksOf(null)).toEqual([
    {
      with: 'herdr',
      what: 'terminals',
      state: 'failed',
      found: 0,
      of: 0,
      why: 'Herdr did not give its list of terminals',
    },
  ])
})

function pane() {
  const state = mkdtempSync(join(tmpdir(), 'inbox-links-'))
  const w = {
    listed: [terminal('t1')] as ReturnType<typeof terminal>[] | null,
    isChecking: false,
    isDiskFull: false,
    writes: 0,
  }
  const ticks: (() => void)[] = []
  let task: Promise<void> = Promise.resolve()
  const cx = {
    timer: { every: (_ms: number, fn: (cx: never) => void) => void ticks.push(() => fn(cx as never)) },
    spawn: (body: (cx: never) => Promise<void>) => void (task = body(cx as never)),
  }
  const calls = {
    terminals: () => {
      if (w.listed === null) throw new Error('no list')
      return w.listed
    },
    isChecking: () => w.isChecking,
    run: async (args: readonly string[]) => {
      w.writes++
      const env = w.isDiskFull ? { XDG_STATE_HOME: '/dev/null' } : { XDG_STATE_HOME: state }
      const { exitCode } = Bun.spawnSync([...args], { env: { PATH: '/usr/bin:/bin', ...env }, stderr: 'ignore' })
      return { code: exitCode, stdout: '', stderr: '' }
    },
  }
  const start = (shared = { written: null, writes: new ReadGate() }) => startLinkReport(calls, cx, shared)
  const tick = async () => {
    for (const run of ticks) {
      run()
      await task
    }
  }
  const folder = join(state, 'inbox')
  const report = () => JSON.parse(readFileSync(join(folder, 'links.json'), 'utf8'))

  return { w, start, tick, folder, report, remove: () => rmSync(state, { recursive: true }) }
}

test('the panes of one app write the report once, and again when a count changes', async () => {
  const p = pane()
  const shared = { written: null, writes: new ReadGate() }
  p.start(shared)
  p.start(shared)
  await p.tick()
  await p.tick()
  expect(p.w.writes).toBe(1)
  expect(p.report()).toEqual({
    format: 1,
    tool: 'inbox',
    version,
    links: [{ with: 'herdr', what: 'terminals', state: 'read', found: 1, of: 1, why: null, at: expect.any(String) }],
  })
  expect(Date.now() - Date.parse(p.report().links[0].at)).toBeLessThan(60_000)
  expect(readdirSync(p.folder)).toEqual(['links.json'])
  expect(statSync(join(p.folder, 'links.json')).mode & 0o777).toBe(0o600)

  p.w.listed = null
  await p.tick()
  expect(p.w.writes).toBe(2)
  expect(p.report().links[0].state).toBe('failed')
  p.remove()
})

test('a report has every field listed for other tools, with the type listed', async () => {
  const p = pane()
  p.w.listed = [session('t1'), session('t2', sub('t1'))]
  p.start()
  await p.tick()
  const written = p.report()
  p.w.listed = null
  await p.tick()
  const reports = [written, p.report()]
  p.remove()
  const page = readFileSync(join(import.meta.dir, '../../docs/for-other-tools.md'), 'utf8')
  const fields = page.split('\n## Which links work')[1]?.split('| `with` |')[0] ?? ''
  const rows = [...fields.matchAll(/^\| `([^`]+)` \| ([^|]+) \|/gm)]
  expect(rows.length).toBeGreaterThan(0)

  for (const [, name = '', type = ''] of rows) {
    const types = type.replaceAll('`', '').split(' or ')
    const field = name.replace('links[].', '')
    const values = reports.flatMap(r => (field === name ? [r[name]] : r.links.map((link: Labels) => link[field])))
    for (const value of values)
      expect([name, value, types.some(t => [JSON.stringify(value), typeof value].includes(t))]).toEqual([
        name,
        value,
        true,
      ])
  }
})

test('an unchanged report is written again an hour later, so a reader can tell it from one a closed pane left', async () => {
  const p = pane()
  p.start()
  try {
    for (const minutes of [0, 59, 60]) {
      setSystemTime(new Date(Date.UTC(2026, 0, 1, 0, minutes)))
      await p.tick()
    }
    expect(p.w.writes).toBe(2)
    expect(p.report().links[0].at).toBe('2026-01-01T01:00:00.000Z')
  } finally {
    setSystemTime()
    p.remove()
  }
})

test('a write that failed runs again at the next check', async () => {
  const p = pane()
  p.w.isDiskFull = true
  p.start()
  await p.tick()
  p.w.isDiskFull = false
  await p.tick()
  await p.tick()
  expect(p.w.writes).toBe(2)
  expect(p.report().links).toHaveLength(1)
  p.remove()
})

test('a write that was cut off leaves no file for good', async () => {
  const p = pane()
  mkdirSync(p.folder)
  const left = join(p.folder, 'links.tmp.cutoff')
  writeFileSync(left, '{')
  utimesSync(left, 0, 0)
  p.start()
  await p.tick()
  expect(readdirSync(p.folder)).toEqual(['links.json'])
  p.remove()
})

test('herdr-app check starts no report', async () => {
  const p = pane()
  p.w.isChecking = true
  p.start()
  await p.tick()
  expect(p.w.writes).toBe(0)
  p.remove()
})
