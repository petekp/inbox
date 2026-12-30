import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { revision } from '../revision.mjs'
import { readSettings, changes } from '../settings.mjs'
import { fromFile } from '../src/source.js'

const root = join(import.meta.dir, '../../..')
for (const key of ['STUDIO_GUEST', 'STUDIO_INPUT', 'STUDIO_SESSION', 'STUDIO_PLUGIN', 'STUDIO_VNC_LOG']) {
  if (!process.env[key]) throw Error('Missing ' + key + '. See the Claude desktop setup in the Studio README.')
}
const base = revision(root)
const { sources, files } = await readSettings(root)
await import('../build.mjs')
const html = await Bun.file(join(import.meta.dir, '../dist/index.html')).text()
if (revision(root) !== base) throw Error('Source changed. Restart Studio.')
const route = '/' + crypto.randomUUID()
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' }
const json = (data, status = 200) => Response.json(data, { status, headers })
let busy = false
let blocked = false

async function capture(request) {
  const design = await request.json()
  if (design?.base !== base)
    return json({ error: 'This Studio page uses another source revision. Reload the page.' }, 409)
  const { values, unknown, stale, review } = fromFile(design, sources, base)
  if (unknown.length || stale.length || review.length)
    return json({ error: 'The design contains invalid or outdated settings.' }, 400)
  const plugin = new Map()
  if (revision(root, plugin) !== base) return json({ error: 'Sources changed. Restart Studio.', stale: true }, 409)
  for (const [file, text] of changes(files, values, sources)) {
    if (plugin.has(file)) plugin.set(file, text)
  }
  const dir = await mkdtemp(join(tmpdir(), 'studio-'))
  try {
    for (const [file, data] of plugin) await Bun.write(join(dir, file), data)
    const worker = Bun.spawn(['uv', 'run', '--with', 'vncdotool', 'python', join(import.meta.dir, 'capture.py'), dir], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'inherit',
    })
    const result = await worker.exited
    if (result === 3) {
      blocked = true
      return json({ error: 'Session changed. Stop and check the VM before restarting Studio.' }, 502)
    }
    if (result !== 0) return json({ error: 'No verified frame. Check the VM and Studio log.' }, 502)
    if (revision(root) !== base) return json({ error: 'Sources changed. Restart Studio.', stale: true }, 409)
    const info = await Bun.file(join(dir, 'frame.json')).json()
    const png = Buffer.from(await Bun.file(join(dir, 'pane.png')).arrayBuffer()).toString('base64')
    return json({ info, png, base, values })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.STUDIO_PORT ?? 0),
  maxRequestBodySize: 128 * 1024,
  idleTimeout: 255,
  async fetch(request, server) {
    const origin = 'http://127.0.0.1:' + server.port
    const url = new URL(request.url)
    if (url.origin !== origin || url.pathname !== route) return new Response(null, { status: 404 })
    if (request.method === 'GET')
      return new Response(html.replace('<html lang="en">', '<html lang="en" data-desktop>'), {
        headers: { ...headers, 'Content-Type': 'text/html;charset=utf-8' },
      })
    if (
      request.method !== 'POST' ||
      request.headers.get('origin') !== origin ||
      request.headers.get('content-type') !== 'application/json'
    )
      return new Response(null, { status: 403 })
    if (blocked) return json({ error: 'Check the VM and restart Studio.' }, 503)
    if (busy) return json({ error: 'Another capture is running. Try again when it finishes.' }, 409)
    busy = true
    try {
      return await capture(request)
    } catch (error) {
      console.error(error.message)
      return json({ error: 'Could not read this design. Check the source revision.' }, 400)
    } finally {
      busy = false
    }
  },
})
console.log('Studio with Claude desktop: http://127.0.0.1:' + server.port + route)
