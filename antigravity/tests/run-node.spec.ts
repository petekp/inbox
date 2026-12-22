import { afterEach, expect, test } from 'bun:test'
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const folders: string[] = []
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const nodeOnPath = Bun.which('node')
if (!nodeOnPath) throw new Error('These tests run run-node.sh with a Node, and no node is on PATH.')
const realNode = Bun.spawnSync([nodeOnPath, '-p', 'process.execPath']).stdout.toString().trim()
const realVersion = Bun.spawnSync([realNode, '--version']).stdout.toString().trim()
const realMajor = Number(realVersion.slice(1).split('.')[0])

function plugin(major = 22) {
  const dist = mkdtempSync(join(tmpdir(), 'agy-run-node-'))
  folders.push(dist)
  const source = readFileSync(join(import.meta.dir, '..', 'src', 'run-node.sh'), 'utf8')
  writeFileSync(join(dist, 'run-node.sh'), source.replaceAll('@NODE_MAJOR@', String(major)))
  writeFileSync(
    join(dist, 'program.mjs'),
    'process.stdout.write(JSON.stringify({ ppid: process.ppid, node: process.execPath, args: process.argv.slice(2) }))',
  )
  const bin = join(dist, 'bin')
  mkdirSync(bin)
  const runIn = (env: Record<string, string>, ...args: string[]) => {
    const r = Bun.spawnSync(['/bin/sh', join(dist, 'run-node.sh'), ...args], { env })
    return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() }
  }
  const run = (path: string, ...args: string[]) => runIn({ PATH: path }, ...args)
  const nodePath = () => readFileSync(join(dist, 'node-path'), 'utf8').split('\n')[0]

  return { dist, bin, run, runIn, nodePath, program: join(dist, 'program.mjs') }
}

test('runs the program with the Node in node-path, which stays a direct child of the caller', () => {
  const p = plugin()
  writeFileSync(join(p.dist, 'node-path'), `${realNode}\n`)

  const r = p.run('/usr/bin:/bin', p.program, 'a b')

  expect(JSON.parse(r.stdout)).toEqual({ ppid: process.pid, node: realNode, args: ['a b'] })
})

test("once node-path's Node is gone, runs the real Node behind a shim on PATH and saves its path", () => {
  const p = plugin()
  writeFileSync(join(p.dist, 'node-path'), `${join(p.dist, 'removed', 'node')}\n`)
  writeFileSync(join(p.bin, 'node'), `#!/bin/sh\n'${realNode}' "$@"\nexit $?\n`)
  chmodSync(join(p.bin, 'node'), 0o755)

  const r = p.run(`${p.bin}:/usr/bin:/bin`, p.program)

  expect(JSON.parse(r.stdout)).toMatchObject({ ppid: process.pid, node: realNode })
  expect(p.nodePath()).toBe(realNode)
})

test('without a new enough Node, says why: a hook prints {}, the permission hook asks, and anything else exits 1', () => {
  const p = plugin(realMajor + 1)
  writeFileSync(join(p.dist, 'node-path'), `${join(p.dist, 'removed', 'node')}\n`)
  const path = `${join(realNode, '..')}:/usr/bin:/bin`

  const hook = p.run(path, '--hook', p.program)
  const approve = p.run(path, '--approve', p.program)
  const server = p.run(path, p.program)

  expect(hook).toMatchObject({ code: 0, stdout: '{}' })
  expect(approve).toMatchObject({ code: 0, stdout: '{"decision":"ask"}' })
  expect(hook.stderr).toContain(`it needs Node.js ${realMajor + 1} or later`)
  expect(hook.stderr).toContain(`is ${realVersion}`)
  expect(server).toMatchObject({ code: 1, stdout: '' })
  expect(p.nodePath()).toBe(join(p.dist, 'removed', 'node'))
})

test("checks the saved Node's version again once its file changed, and a hook then says why in herdr.log", () => {
  const p = plugin(realMajor + 1)
  const saved = join(p.bin, 'node')
  writeFileSync(saved, `#!/bin/sh\nexec '${realNode}' "$@"\n`)
  chmodSync(saved, 0o755)
  const fileLine = Bun.spawnSync(['ls', '-lnL', saved]).stdout.toString().trim()
  writeFileSync(join(p.dist, 'node-path'), `${saved}\n${fileLine}\n`)
  const data = join(p.dist, 'data')
  mkdirSync(data)

  const unchanged = p.run('/usr/bin:/bin', p.program)
  appendFileSync(saved, '# replaced by an older Node\n')
  const hook = p.runIn({ PATH: '/usr/bin:/bin', PLUGIN_DATA: data }, '--hook', p.program)

  expect(JSON.parse(unchanged.stdout)).toMatchObject({ node: realNode })
  expect(hook).toMatchObject({ code: 0, stdout: '{}' })
  expect(hook.stderr).toContain(`The Node the inbox was installed with, ${saved}, is ${realVersion}`)
  expect(readFileSync(join(data, 'herdr.log'), 'utf8')).toContain(
    `agy: Could not start program.mjs: it needs Node.js ${realMajor + 1} or later.`,
  )
})
