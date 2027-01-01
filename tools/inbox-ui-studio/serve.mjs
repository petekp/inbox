import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { watch } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { checkout, clientPaths, revision } from './revision.mjs'

const run = promisify(execFile)
const next = process.argv.includes('--next')
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' }
const json = (data, status = 200) => Response.json(data, { status, headers })
async function commit() {
  const result = await run('git', ['rev-parse', next ? 'origin/next' : 'HEAD'], { cwd: checkout })
  return result.stdout.trim()
}
const scratch = join(checkout, '.derived-data')
const workspace = createHash('sha256')
  .update(next ? 'next' : checkout)
  .digest('hex')
const route = '/' + crypto.randomUUID()

async function build(ref) {
  const dir = await mkdtemp(join(scratch, 'studio-'))
  try {
    const root = ref ? join(dir, 'inbox') : checkout
    if (ref) {
      await mkdir(root)
      const archive = join(dir, 'source.tar')
      await run('git', ['archive', '-o', archive, ref, '--', ...clientPaths], { cwd: checkout })
      await run('tar', ['-xf', archive, '-C', root])
      await rm(archive)
    }
    const output = join(dir, 'index.html')
    const env = { ...process.env, STUDIO_SOURCE: root, STUDIO_OUTPUT: output }
    if (ref) env.STUDIO_NEXT_COMMIT = ref
    else delete env.STUDIO_NEXT_COMMIT
    await run(process.execPath, [join(import.meta.dir, 'build.mjs')], { cwd: checkout, env })
    const html = await readFile(output, 'utf8')
    const base = revision(root, undefined, ref)
    if (!html.includes('"base":"' + base + '"')) throw Error('Source changed while building.')
    return { dir, root, ref, html, base }
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}

export async function serve(capture) {
  await mkdir(scratch, { recursive: true })
  let attempted, current
  let building = false,
    busy = false,
    dirty = true,
    stopping = false
  let failed = '',
    offline = ''
  async function fetchNext() {
    try {
      await run(
        'git',
        [
          'fetch',
          '--quiet',
          '--no-tags',
          '--no-write-fetch-head',
          'origin',
          'refs/heads/next:refs/remotes/origin/next',
        ],
        {
          cwd: checkout,
          timeout: 20000,
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        },
      )
      offline = ''
    } catch {
      offline = 'Could not fetch next. Showing the last available commit.'
    }
  }
  async function refresh() {
    if (stopping || busy || building) return
    building = true
    try {
      const head = await commit()
      if (head === attempted && !dirty) return
      attempted = head
      dirty = false
      if (
        current &&
        (!next || head === current.ref) &&
        revision(current.root, undefined, current.ref) === current.base
      ) {
        failed = ''
        return
      }
      const updated = await build(next ? head : undefined)
      const old = current
      current = updated
      failed = ''
      if (old) await rm(old.dir, { recursive: true, force: true })
    } catch (error) {
      if (!current) throw error
      failed = 'Build failed. Showing the last working preview.'
      console.error(error.stderr || error.message)
    } finally {
      building = false
    }
  }
  if (next) await fetchNext()
  await refresh()
  const mark = () => {
    dirty = true
  }
  for (const path of ['tools/inbox-ui-studio', 'tools/videos/public/fonts', ...(next ? [] : clientPaths)]) {
    watch(join(checkout, path), { recursive: true }, (_, name) => {
      if (!name || !/^(dist|node_modules)\//.test(name)) mark()
    }).on('error', mark)
  }
  setInterval(refresh, 1500)
  setInterval(mark, 30000)
  if (next) setInterval(fetchNext, 60000)

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: Number(process.env.STUDIO_PORT ?? (capture ? 4763 : next ? 4762 : 4761)),
    maxRequestBodySize: 128 * 1024,
    idleTimeout: 255,
    async fetch(request, server) {
      const origin = 'http://127.0.0.1:' + server.port
      const url = new URL(request.url)
      if (url.origin !== origin || url.pathname !== route) return new Response(null, { status: 404 })
      if (request.method === 'GET') {
        if (url.search === '?revision') return json({ base: current.base, warning: failed || offline })
        const flags =
          'data-workspace="' +
          workspace +
          (capture ? '-desktop' : '') +
          '" data-watch="' +
          (next ? 'next' : 'checkout') +
          '"' +
          (capture ? ' data-desktop' : '')
        return new Response(current.html.replace('<html lang="en">', '<html lang="en" ' + flags + '>'), {
          headers: { ...headers, 'Content-Type': 'text/html;charset=utf-8' },
        })
      }
      if (
        !capture ||
        request.method !== 'POST' ||
        request.headers.get('origin') !== origin ||
        request.headers.get('content-type') !== 'application/json'
      )
        return new Response(null, { status: 403 })
      if (busy) return json({ error: 'Another capture is running. Try again when it finishes.' }, 409)
      while (building) await Bun.sleep(100)
      if (busy || failed) return json({ error: 'Wait for Studio to finish updating.' }, 409)
      busy = true
      try {
        const response = await capture(request, current)
        if (next && current.ref !== (await commit()))
          return json({ error: 'New source available. Updating…', stale: true }, 409)
        return response
      } catch (error) {
        console.error(error.message)
        return json({ error: 'Could not read this design. Check the source revision.' }, 400)
      } finally {
        busy = false
      }
    },
  })
  const close = async () => {
    stopping = true
    server.stop()
    while (busy || building) await Bun.sleep(100)
    await rm(current.dir, { recursive: true, force: true })
    process.exit(0)
  }
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
  const label = capture ? 'Studio with Claude desktop' : 'Inbox UI Studio'
  console.log(label + ': http://127.0.0.1:' + server.port + route)
}
if (import.meta.main) await serve()
