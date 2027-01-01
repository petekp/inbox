import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { revision } from '../revision.mjs'
import { readSettings, changes } from '../settings.mjs'
import { fromFile } from '../src/source.js'

import { serve } from '../serve.mjs'
for (const key of ['STUDIO_GUEST', 'STUDIO_INPUT', 'STUDIO_SESSION', 'STUDIO_PLUGIN', 'STUDIO_VNC_LOG']) {
  if (!process.env[key]) throw Error('Missing ' + key + '. See the Claude desktop setup in the Studio README.')
}
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' }
const json = (data, status = 200) => Response.json(data, { status, headers })
let blocked = false

async function capture(request, { root, base, ref }) {
  if (blocked) return json({ error: 'Check the VM and restart Studio.' }, 503)
  const { sources, files } = await readSettings(root)
  const design = await request.json()
  if (design?.base !== base)
    return json({ error: 'This Studio page uses another source revision. Reload the page.' }, 409)
  const { values, unknown, stale, review } = fromFile(design, sources, base)
  if (unknown.length || stale.length || review.length)
    return json({ error: 'The design contains invalid or outdated settings.' }, 400)
  const plugin = new Map()
  if (revision(root, plugin, ref) !== base)
    return json({ error: 'Sources changed. Waiting for the new build.', stale: true }, 409)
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
    if (revision(root, undefined, ref) !== base)
      return json({ error: 'Sources changed. Waiting for the new build.', stale: true }, 409)
    const info = await Bun.file(join(dir, 'frame.json')).json()
    const png = Buffer.from(await Bun.file(join(dir, 'pane.png')).arrayBuffer()).toString('base64')
    return json({ info, png, base, values })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

await serve(capture)
