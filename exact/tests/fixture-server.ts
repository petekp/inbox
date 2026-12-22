import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { closeSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Result } from '../app.contract'
import { VIEW_SCHEMA } from '../wire-schema'

export async function startFixture(
  options: {
    protocol?: '1' | '2'
    agent?: string
    stopped?: boolean
    openDialog?: boolean
    sendHeld?: boolean
    trimmed?: boolean
    hooksTrust?: 'modified' | 'removed'
    longAges?: boolean
    sharedTab?: boolean
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'inbox-client-fixture-'))
  let child: ReturnType<typeof Bun.spawn> | null = null
  const stop = async () => {
    child?.kill()
    if (child) await child.exited
    await rm(root, { recursive: true, force: true })
  }
  try {
    const reserved = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
    const port = reserved.port
    reserved.stop(true)
    const origin = `http://127.0.0.1:${port}`
    const log = openSync(join(root, 'server.log'), 'w')
    try {
      child = Bun.spawn([process.execPath, resolve(import.meta.dir, '../tools/fixture.ts')], {
        cwd: resolve(import.meta.dir, '../..'),
        env: {
          PATH: process.env.PATH ?? '/usr/bin:/bin',
          INBOX_FIXTURE_ROOT: root,
          INBOX_EXPERIMENTAL_PROTOCOL: options.protocol ?? '2',
          INBOX_PORT: String(port),
          INBOX_DIST: join(root, 'unused-dist'),
          ...(options.agent && { INBOX_FIXTURE_AGENT: options.agent }),
          ...(options.stopped && { INBOX_FIXTURE_STOPPED: '1' }),
          ...(options.openDialog && { INBOX_FIXTURE_OPEN_DIALOG: '1' }),
          ...(options.sendHeld && { INBOX_FIXTURE_SEND_HELD: '1' }),
          ...(options.trimmed && { INBOX_FIXTURE_TRIMMED: '1' }),
          ...(options.hooksTrust && { INBOX_FIXTURE_HOOKS_TRUST: options.hooksTrust }),
          ...(options.longAges && { INBOX_FIXTURE_LONG_AGES: '1' }),
          ...(options.sharedTab && { INBOX_FIXTURE_SHARED_TAB: '1' }),
        },
        stdout: log,
        stderr: log,
      })
    } finally {
      closeSync(log)
    }
    let session = ''
    for (let attempt = 0; attempt < 200; attempt++) {
      const response = await fetch(origin + '/api/sessions').catch(() => null)
      if (response?.ok) {
        const data = (await response.json()) as { defaultId: string }
        if (data.defaultId) {
          session = data.defaultId
          break
        }
      }
      if (child.exitCode !== null) throw new Error(await readFile(join(root, 'server.log'), 'utf8'))
      await Bun.sleep(25)
    }
    if (!session) throw new Error('The isolated fixture did not start.')
    const view = (await (
      await fetch(`${origin}/api/view?schema=${VIEW_SCHEMA}&session=${session}`)
    ).json()) as Result<'loadInbox'>
    return { root, origin, session, view, stop }
  } catch (error) {
    await stop()
    throw error
  }
}
