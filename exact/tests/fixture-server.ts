import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { closeSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Result } from '../app.contract'
import { makeCode } from '../bridge/access-codes'
import { HELPER_HEADER, VIEW_SCHEMA } from '../wire-schema'

export const PRIVATE_HOST = 'mac.tail0000.ts.net:8443'
export const PRIVATE = { origin: `https://${PRIVATE_HOST}`, user: 'person@example.com' }
export const SERVE_HEADERS = {
  host: PRIVATE_HOST,
  'tailscale-user-login': PRIVATE.user,
  'x-forwarded-for': '100.64.0.7',
  'x-forwarded-host': PRIVATE_HOST,
  'x-forwarded-proto': 'https',
}

export type FixtureFetch = (
  path: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<Response>

export async function openedBrowser(origin: string, root: string): Promise<string> {
  const body = new URLSearchParams({ code: (await makeCode('open', root)).code })
  const response = await fetch(origin + '/open', { method: 'POST', body, headers: { origin: 'null' } })
  const cookie = response.headers.get('set-cookie')?.split(';')[0]
  if (!cookie) throw new Error(`The fixture gave no browser key: ${response.status}`)
  return cookie
}

/** The page inside a preview the iPhone app was given, asked for as that page's frame asks. */
export function framedPage(read: FixtureFetch, effect: { kind: string; value: string } | undefined): Promise<Response> {
  if (effect?.kind !== 'preview') throw new Error('The action opened no preview.')
  return read(effect.value.replace(/frame$/, 'files/'), { headers: { cookie: '', 'sec-fetch-dest': 'iframe' } })
}

export async function startFixture(
  options: {
    protocol?: '1' | '2'
    agent?: string
    stopped?: boolean
    lostTurn?: boolean
    openDialog?: boolean
    sendHeld?: boolean
    trimmed?: boolean
    hooksTrust?: 'modified' | 'removed'
    longAges?: boolean
    sharedTab?: boolean
    namesAnother?: boolean
    privateEntrance?: { origin: string; user: string }
    dist?: string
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
          INBOX_DIST: options.dist ?? join(root, 'unused-dist'),
          ...(options.agent && { INBOX_FIXTURE_AGENT: options.agent }),
          ...(options.stopped && { INBOX_FIXTURE_STOPPED: '1' }),
          ...(options.lostTurn && { INBOX_FIXTURE_LOST_TURN: '1' }),
          ...(options.openDialog && { INBOX_FIXTURE_OPEN_DIALOG: '1' }),
          ...(options.sendHeld && { INBOX_FIXTURE_SEND_HELD: '1' }),
          ...(options.trimmed && { INBOX_FIXTURE_TRIMMED: '1' }),
          ...(options.hooksTrust && { INBOX_FIXTURE_HOOKS_TRUST: options.hooksTrust }),
          ...(options.longAges && { INBOX_FIXTURE_LONG_AGES: '1' }),
          ...(options.namesAnother && { INBOX_FIXTURE_NAMES_ANOTHER: '1' }),
          ...(options.sharedTab && { INBOX_FIXTURE_SHARED_TAB: '1' }),
          ...(options.privateEntrance && {
            INBOX_ORIGIN: options.privateEntrance.origin,
            INBOX_TAILSCALE_USER: options.privateEntrance.user,
          }),
        },
        stdout: log,
        stderr: log,
      })
    } finally {
      closeSync(log)
    }
    let cookie = ''
    const fetchAsBrowser: FixtureFetch = (path, init = {}) =>
      fetch(origin + path, { ...init, headers: { cookie, ...init.headers } })
    let session = ''
    for (let attempt = 0; attempt < 200; attempt++) {
      const isUp = (await fetch(origin).catch(() => null))?.headers.get(HELPER_HEADER) === '1'
      if (isUp && cookie === '') cookie = await openedBrowser(origin, root)
      const response = isUp ? await fetchAsBrowser('/api/sessions') : null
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
      await fetchAsBrowser(`/api/view?schema=${VIEW_SCHEMA}&session=${session}`)
    ).json()) as Result<'loadInbox'>
    return { root, origin, cookie, session, view, stop, fetch: fetchAsBrowser }
  } catch (error) {
    await stop()
    throw error
  }
}
