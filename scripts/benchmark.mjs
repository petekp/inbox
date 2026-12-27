import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const scripts = dirname(fileURLToPath(import.meta.url))
const root = dirname(scripts)
const tools = join(scripts, 'benchmark')
const runtimes = {
  core: 'node',
  save: 'node',
  codex: 'node',
  'codex-turn': 'node',
  antigravity: 'node',
  'antigravity-poll': 'node',
  omp: 'bun',
  herdr: 'bun',
  exact: 'bun',
  'exact-cache': 'bun',
  'exact-select': 'bun',
  'claude-terminal': 'claude',
  'claude-desktop': 'claude',
}
const { values } = parseArgs({
  options: {
    base: { type: 'string' },
    samples: { type: 'string', default: '6' },
    only: { type: 'string', multiple: true },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
})
if (values.help) {
  console.log('node scripts/benchmark.mjs [--base REVISION] [--samples N] [--only CASE] [--json]')
  console.log('Measures committed HEAD. Add --base for a trusted local comparison. Repeat --only to select cases.')
  console.log('Cases: ' + Object.keys(runtimes).join(', '))
  process.exit(0)
}
const cases = values.only?.length ? [...new Set(values.only)] : Object.keys(runtimes)
const samples = Number(values.samples)
if (!Number.isSafeInteger(samples) || samples <= 0) throw Error('--samples must be a positive integer')
for (const name of cases) if (!Object.hasOwn(runtimes, name)) throw Error('Unknown case: ' + name)
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 64 * 1024 * 1024 })
const revision = ref =>
  git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}')
    .toString()
    .trim()
const revisions = { head: revision('HEAD') }
if (values.base) revisions.base = revision(values.base)
const { buildSync } = await import('esbuild')
const scratch = mkdtempSync(join(tmpdir(), 'inbox-benchmark-'))
const read = path => readFileSync(path, 'utf8')
const mac = process.platform === 'darwin'
const log = message => {
  if (!values.json) console.log(message)
}
function stage(version, commit) {
  const dir = join(scratch, version)
  mkdirSync(dir)
  const archive = git(
    'archive',
    commit,
    '--',
    'package.json',
    'tsconfig.json',
    '.claude-plugin',
    'types',
    'core',
    'hooks',
    'node-host',
    'tests',
    'evals',
    'codex/src',
    'omp/src',
    'omp/tests/panel-harness.ts',
    'herdr/src',
    'herdr/tests/fixtures.ts',
    'antigravity/src',
    'antigravity/tests/desktop-world.ts',
    'exact',
    ':(exclude,glob)**/*.test.ts*',
    ':(exclude,glob)**/*.spec.ts*',
  )
  execFileSync('tar', ['-xf', '-', '-C', dir], { input: archive })
  const source = join(dir, 'scripts', 'benchmark')
  mkdirSync(source, { recursive: true })
  for (const name of cases) {
    if (runtimes[name] === 'claude') continue
    buildSync({
      stdin: { contents: read(join(tools, 'workload.mjs')), resolveDir: source, sourcefile: 'workload.mjs' },
      absWorkingDir: dir,
      tsconfigRaw: {},
      nodePaths: [join(root, 'node_modules')],
      bundle: true,
      platform: 'node',
      target: 'node24',
      format: 'esm',
      outfile: join(dir, name + '.mjs'),
      define: { __TASK__: JSON.stringify(name), VERSION: '"benchmark"', SERVER_BUILD: '"benchmark"' },
    })
  }
  return dir
}

function command(dir, name) {
  const runtime = runtimes[name]
  if (runtime === 'claude') {
    const surface = name.slice('claude-'.length)
    const template = read(join(tools, 'pane.ts.in'))
    writeFileSync(join(dir, 'tests', 'measure.test.ts'), template.replace('BENCHMARK_SURFACE', surface))
    return ['claude', 'plugin', 'test', dir]
  }
  const prefix = runtime === 'node' ? [process.execPath, '--expose-gc'] : ['bun']
  return [...prefix, join(dir, name + '.mjs'), join(scratch, 'data')]
}
function environment(home) {
  return {
    HOME: home,
    PATH: process.env.PATH,
    TZ: 'UTC',
    LANG: 'en_US.UTF-8',
    XDG_STATE_HOME: join(home, 'state'),
    CLAUDE_CONFIG_DIR: join(home, 'config'),
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  }
}
function run(dir, name) {
  const home = join(scratch, 'data')
  mkdirSync(home)
  try {
    const args = command(dir, name)
    const [exe, ...params] = mac ? ['/usr/bin/time', '-l', ...args] : args
    const job = spawnSync(exe, params, {
      cwd: home,
      env: environment(home),
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 60000,
    })
    if (job.error) throw job.error
    const text = job.stdout + '\n' + job.stderr
    if (job.status !== 0) throw Error(name + ' failed: ' + text.slice(-3000))
    const line = text.split('\n').find(l => l.startsWith('INBOX_BENCHMARK '))
    if (!line) throw Error('No measurement for ' + name)
    const { times, heap, result } = JSON.parse(line.slice('INBOX_BENCHMARK '.length))
    if (!times?.length || times.some(t => !Number.isFinite(t) || t < 0) || result == null)
      throw Error('Invalid sample for ' + name)
    const footprint = text.match(/^\s*(\d+)\s+peak memory footprint/m)
    if (mac && !footprint) throw Error('Missing process footprint for ' + name)
    return {
      times,
      ms: median(times),
      heapMiB: heap == null ? null : heap / 2 ** 20,
      peakMiB: footprint ? Number(footprint[1]) / 2 ** 20 : null,
      result,
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function median(xs) {
  const ordered = xs.toSorted((a, b) => a - b)
  return (ordered[Math.floor((xs.length - 1) / 2)] + ordered[Math.floor(xs.length / 2)]) / 2
}
function summarize(observations) {
  const summary = {}
  for (const field of ['ms', 'peakMiB', 'heapMiB']) {
    const series = observations.map(r => r[field])
    summary[field] = series.includes(null) ? null : median(series)
  }
  return summary
}

try {
  const roots = Object.fromEntries(Object.entries(revisions).map(([key, commit]) => [key, stage(key, commit)]))
  const versions = { node: process.version }
  for (const runtime of new Set(cases.map(name => runtimes[name]))) {
    if (runtime !== 'node')
      versions[runtime] = execFileSync(runtime, ['--version'], {
        env: environment(scratch),
        cwd: scratch,
        encoding: 'utf8',
      }).trim()
  }
  const driver = createHash('sha256')
  for (const path of [fileURLToPath(import.meta.url), join(tools, 'workload.mjs'), join(tools, 'pane.ts.in')])
    driver.update(read(path))
  const driverSha256 = driver.digest('hex')
  const results = []
  log('Commits: ' + JSON.stringify(revisions))
  log('Median milliseconds, peak footprint MiB, post-GC JS heap MiB. A dash means unavailable.')
  for (const name of cases) {
    const observations = []
    const order = Object.keys(roots)
    let reference
    for (let block = 0; block < samples; block++) {
      for (const version of order) {
        const { result, ...data } = run(roots[version], name)
        const encoded = JSON.stringify(result)
        reference ??= encoded
        if (reference !== encoded)
          throw Error('The ' + name + ' result changed between samples. Check both revisions before comparing.')
        observations.push({ block, version, ...data })
      }
      order.reverse()
    }
    const summary = {}
    for (const version of ['base', 'head']) {
      if (!roots[version]) continue
      const medians = summarize(observations.filter(x => x.version === version))
      summary[version] = medians
      log([name.padEnd(19), version, ...Object.values(medians).map(v => (v == null ? '-' : v.toFixed(3)))].join('\t'))
    }
    results.push({
      name,
      runtime: runtimes[name],
      summary,
      observations,
      outputSha256: createHash('sha256').update(reference).digest('hex'),
    })
  }
  if (values.json)
    console.log(
      JSON.stringify({
        revisions,
        samples,
        platform: process.platform,
        arch: process.arch,
        versions,
        driverSha256,
        results,
      }),
    )
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
