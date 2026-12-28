import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { tempDir } from './helpers'
import { fixture } from './structure-fixtures'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

function runNode(script: string, args: string[], cwd = ROOT) {
  return spawnSync(process.execPath, [join(ROOT, script), ...args], { cwd, encoding: 'utf8' })
}

test('doc-comments accepts a top-of-file JSDoc header and attached JSDoc comments', t => {
  const f = fixture(t)
  f.write(
    'core/domain/doc-ok.ts',
    `/** Module header comment. */

import { value } from './ledger'

/** Attached doc comment. */
export const doubled = value * 2
`,
  )
  const result = f.check()
  assert.equal(result.status, 0, result.stdout + result.stderr)
})

test('doc-comments rejects stacked and detached JSDoc comments', t => {
  const f = fixture(t)
  f.write(
    'core/domain/doc-bad.ts',
    `import { value } from './ledger'

/** First JSDoc. */
/** Second JSDoc. */
export const stacked = value

/** Detached JSDoc after imports. */

export const detached = value + 1
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.ok(result.stdout.includes('stacked JSDoc'), result.stdout)
  assert.ok(result.stdout.includes('detached JSDoc'), result.stdout)
})

test('doc-comments handles regex character classes, backtick regexes, and JSX text', t => {
  const f = fixture(t)
  f.write('core/domain/regex-ok.ts', 'export const re = /[/**]/\n')
  f.write(
    'core/domain/regex-stacked.ts',
    `export const tick = /\`/
/** First real JSDoc. */
/** Second real JSDoc. */
export const bad = 1
`,
  )
  f.write('hooks/pane/jsx-text-ok.tsx', 'export const el = <div>/** docs */ /** sample */</div>\n')
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.ok(!result.stdout.includes('regex-ok.ts'), result.stdout)
  assert.ok(!result.stdout.includes('jsx-text-ok.tsx'), result.stdout)
  assert.ok(result.stdout.includes('regex-stacked.ts:2 has a stacked JSDoc'), result.stdout)
})

test('type-safety rejects as any, parenthesized any, angle-bracket double casts, and real suppressions including multiline', t => {
  const f = fixture(t)
  f.write(
    'core/domain/ts-bad.ts',
    `// @ts-ignore
export const a = 1 as any
export const b = 2 as unknown as string
export const c = 3 as (any)
export const d = <string><unknown>4
/* reason
 @ts-expect-error */
export const e: number = 'string'
`,
  )
  f.write(
    'core/domain/ts-str-ok.ts',
    `export const example = '// @ts-ignore'
export const tmpl = \`// @ts-expect-error\`
/* explains @ts-expect-error */
export const prose = 1
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.ok(result.stdout.includes('@ts-ignore'), result.stdout)
  assert.ok(result.stdout.includes('@ts-expect-error'), result.stdout)
  assert.ok(!result.stdout.includes('ts-str-ok.ts'), result.stdout)
  assert.equal((result.stdout.match(/casts `as any`/g) ?? []).length, 2, result.stdout)
  assert.ok(result.stdout.includes('`as unknown as`'), result.stdout)
  assert.ok(result.stdout.includes('`<T><unknown>`'), result.stdout)
})

test('error-handling rejects unexplained empty catch blocks and accepts commented ones', t => {
  const f = fixture(t)
  f.write(
    'core/domain/catch-check.ts',
    `export function bad(): void {
  try {
    throw new Error('x')
  } catch {}
}

export function good(): void {
  try {
    throw new Error('x')
  } catch {
    /* Expected fallback. */
  }
}
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.ok(result.stdout.includes('empty catch block'), result.stdout)
  assert.equal((result.stdout.match(/empty catch block/g) ?? []).length, 1, result.stdout)
})

test('io-and-shell handles aliases, fs.promises, shell options, shadowing, and spread overrides', t => {
  const f = fixture(t)
  f.write(
    'core/domain/io-check.ts',
    `import { execSync, spawn } from 'node:child_process'
import fsDefault, { promises as fsPromises } from 'node:fs'
import { writeFile } from 'node:fs/promises'

export async function bad(opts: { flag?: string }): Promise<void> {
  eval('1')
  execSync('echo hi')
  spawn('echo', ['hi'], { shell: true })
  const shellOpts = { shell: true }
  spawn('echo', ['hi'], shellOpts)
  spawn('echo', ['hi'], { shell: '/bin/sh' })
  await writeFile('/tmp/a', 'x')
  await fsPromises.writeFile('/tmp/a2', 'x')
  await fsDefault.promises.writeFile('/tmp/a3', 'x')
  await writeFile('/tmp/a4', 'x', { flag: 'wx', ...opts })
}

export async function good(opts: { flag?: string }, writeFileLocal: () => void): Promise<void> {
  await writeFile('/tmp/b', 'x', { flag: 'wx' })
  await writeFile('/tmp/b2', 'x', { ...opts, flag: 'wx' })
  writeFileLocal()
}

export function shadowed(writeFile: () => void): void {
  writeFile()
}
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.ok(result.stdout.includes('`eval()`'), result.stdout)
  assert.ok(result.stdout.includes('`execSync()`'), result.stdout)
  assert.equal((result.stdout.match(/passes `shell: true`/g) ?? []).length, 2, result.stdout)
  assert.equal((result.stdout.match(/passes `shell` option/g) ?? []).length, 1, result.stdout)
  assert.equal((result.stdout.match(/calls `writeFile\(\)` directly/g) ?? []).length, 4, result.stdout)
  assert.ok(!result.stdout.includes('shadowed'), result.stdout)
})

test('check-exports accepts type-only and empty re-exports while rejecting direct and two-statement value bridges', t => {
  const cleanDir = tempDir()
  t.after(() => rmSync(cleanDir, { recursive: true, force: true }))
  spawnSync('git', ['init', '-q'], { cwd: cleanDir, encoding: 'utf8' })
  cpSync(join(ROOT, 'scripts'), join(cleanDir, 'scripts'), { recursive: true })
  mkdirSync(join(cleanDir, 'codex'))
  symlinkSync(join(ROOT, 'codex/node_modules'), join(cleanDir, 'codex/node_modules'), 'dir')
  mkdirSync(join(cleanDir, 'src'), { recursive: true })
  writeFileSync(join(cleanDir, 'src/a.ts'), 'export type T = { x: number }\n')
  writeFileSync(
    join(cleanDir, 'src/b.ts'),
    "export type { T } from './a'\nexport { type T as U } from './a'\nexport {} from './a'\n",
  )
  writeFileSync(
    join(cleanDir, 'src/c.ts'),
    "import type { T, U } from './b'\nexport const ok = (t: T, u: U) => t.x + u.x\n",
  )
  writeFileSync(join(cleanDir, 'src/d.ts'), "import { ok } from './c'\nconsole.log(ok({ x: 1 }, { x: 2 }))\n")
  const cleanResult = spawnSync(process.execPath, [join(cleanDir, 'scripts/check-exports.mjs')], {
    cwd: cleanDir,
    encoding: 'utf8',
  })
  assert.equal(cleanResult.status, 0, cleanResult.stdout + cleanResult.stderr)

  const badDir = tempDir()
  t.after(() => rmSync(badDir, { recursive: true, force: true }))
  spawnSync('git', ['init', '-q'], { cwd: badDir, encoding: 'utf8' })
  cpSync(join(ROOT, 'scripts'), join(badDir, 'scripts'), { recursive: true })
  mkdirSync(join(badDir, 'codex'))
  symlinkSync(join(ROOT, 'codex/node_modules'), join(badDir, 'codex/node_modules'), 'dir')
  mkdirSync(join(badDir, 'src'), { recursive: true })
  writeFileSync(join(badDir, 'src/a.ts'), 'export const val = 1\nexport const val2 = 2\n')
  writeFileSync(join(badDir, 'src/b.ts'), "export { val } from './a'\n")
  writeFileSync(join(badDir, 'src/b2.ts'), "import { val2 } from './a'\nexport { val2 as bridged }\n")
  writeFileSync(
    join(badDir, 'src/c.ts'),
    "import { val } from './b'\nimport { bridged } from './b2'\nconsole.log(val + bridged)\n",
  )
  const badResult = spawnSync(process.execPath, [join(badDir, 'scripts/check-exports.mjs')], {
    cwd: badDir,
    encoding: 'utf8',
  })
  assert.equal(badResult.status, 1, badResult.stdout + badResult.stderr)
  assert.ok(badResult.stdout.includes("src/b.ts re-exports values from './a'"), badResult.stdout)
  assert.ok(badResult.stdout.includes("src/b2.ts re-exports values from './a'"), badResult.stdout)
})

test('check-finally-locks rejects early-return bypass, Set key mismatch, try/finally, and re-set, and accepts ReadGate and local sets', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(
    join(dir, 'busy.ts'),
    `let busy = false
const seen = new Set<string>()
async function step(): Promise<void> {}
function log(): void {}
export async function bare(): Promise<void> {
  busy = true
  await step()
  busy = false
}
export async function earlyReturn(fast: boolean): Promise<void> {
  busy = true
  if (fast) {
    busy = false
    return
  }
  await step()
  busy = false
}
export async function setMismatch(a: string, b: string): Promise<void> {
  seen.add(a)
  seen.delete(b)
  await step()
  seen.delete(a)
}
export async function fakeTry(): Promise<void> {
  busy = true
  try {
    await step()
    busy = false
  } finally {
    log()
  }
}
export async function reSet(): Promise<void> {
  busy = true
  await step()
  busy = false
  busy = true
}
export async function safeLocal(): Promise<void> {
  const localSeen = new Set<string>()
  localSeen.add('a')
  await step()
  localSeen.delete('a')
}
export async function safeLease(): Promise<void> {
  const gate = { release: () => undefined }
  try {
    await step()
  } finally {
    gate.release()
  }
}
`,
  )
  const result = runNode('scripts/check-finally-locks.mjs', [dir])
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.equal(
    (result.stderr.match(/resets `busy` after an await without a finally block/g) ?? []).length,
    4,
    result.stderr,
  )
  assert.equal(
    (result.stderr.match(/resets `seen` after an await without a finally block/g) ?? []).length,
    1,
    result.stderr,
  )
  assert.ok(!result.stderr.includes('localSeen'), result.stderr)
  assert.ok(!result.stderr.includes('gate'), result.stderr)
})
