import { VIEW_REQUEST_BYTES } from '../view-limits'
import { HELPER_HEADER, VIEW_SCHEMA_HEADER } from '../wire-schema'
import { artifactResponse } from './artifacts'
import { parseViewSchema, viewRequest } from './view-request'
import { helpView } from './help-view'
import { clientSnapshot, schemaMismatch } from './client-schema'
import { prepareLocal } from './local-actions'
import { heartbeat } from './viewers'
import { webDistMissingMessage, webDistStaleWarning, webDistStatus } from './web-dist'
import { resolve, sep } from 'node:path'
import { readFile } from 'node:fs/promises'
import { submitPress, readReceipt } from './commands'
import { sessionDirectory, selectedView } from './catalog'
import { appRoot, runtimeRoot, webDistRoot } from '../tools/paths'

const saved: unknown = await readFile(resolve(runtimeRoot, 'private-connection.json'), 'utf8').then(
  text => JSON.parse(text),
  error => {
    if (error.code === 'ENOENT') return {}
    throw error
  },
)
if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid private connection settings.')
const raw = saved as Record<string, unknown>
if (raw.origin !== undefined && typeof raw.origin !== 'string') throw new Error('The private origin must be a URL.')
if (raw.user !== undefined && typeof raw.user !== 'string') throw new Error('The Tailscale owner must be a login name.')
if (raw.port !== undefined && typeof raw.port !== 'number') throw new Error('The local port must be a number.')
const settings = { origin: raw.origin, user: raw.user, port: raw.port }
const port = Number(process.env.INBOX_PORT ?? settings.port ?? 8877)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid local Inbox port.')
const publicOrigin = process.env.INBOX_ORIGIN ?? settings.origin ?? `http://127.0.0.1:${port}`
const origin = new URL(publicOrigin).origin
const localOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`])
const expectedUser = process.env.INBOX_TAILSCALE_USER ?? settings.user ?? ''
const dist = resolve(process.env.INBOX_DIST ?? webDistRoot)

function authorize(request: Request) {
  const requestOrigin = request.headers.get('origin')
  const hostOrigin = new URL(request.url).origin
  const isLocal = localOrigins.has(hostOrigin)
  const isProxied =
    request.headers.has('x-forwarded-for') ||
    request.headers.has('x-forwarded-proto') ||
    request.headers.has('tailscale-user-login')
  const hasExpectedOrigin = requestOrigin === null || requestOrigin === origin || localOrigins.has(requestOrigin)
  if (!hasExpectedOrigin || request.headers.get('sec-fetch-site') === 'cross-site') return false
  if (isLocal && !isProxied) return true
  const user = request.headers.get('tailscale-user-login')
  return expectedUser !== '' && user === expectedUser
}

const json = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
  Response.json(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      [HELPER_HEADER]: '1',
      ...extraHeaders,
    },
  })

const server = Bun.serve({
  hostname: '127.0.0.1',
  port,
  maxRequestBodySize: VIEW_REQUEST_BYTES + 1024,
  // In seconds. The session list has taken 17 on a Mac whose cores were all busy.
  idleTimeout: 120,
  async fetch(request) {
    if (!authorize(request)) return json({ error: 'This device cannot access this Inbox.' }, 403)
    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname === '/assets/runtime-origin.json') {
      const isProxied =
        request.headers.has('x-forwarded-for') ||
        request.headers.has('x-forwarded-proto') ||
        request.headers.has('tailscale-user-login')
      const activeOrigin = localOrigins.has(url.origin) && !isProxied ? url.origin : origin
      return json({ origin: activeOrigin })
    }
    if (request.method === 'GET' && url.pathname.startsWith('/api/artifacts/'))
      return artifactResponse(url.pathname.slice('/api/artifacts/'.length))
    if (request.method === 'POST' && url.pathname === '/api/local') {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
        return json({ error: 'Use a JSON request.' }, 415)
      try {
        return json(await prepareLocal(await request.json()))
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : 'This action could not be prepared.' }, 400)
      }
    }
    if (request.method === 'GET' && url.pathname === '/api/help')
      return json(await helpView(url.searchParams.get('session') ?? ''))
    if (request.method === 'GET' && url.pathname === '/api/sessions') return json(await sessionDirectory())
    if ((request.method === 'GET' || request.method === 'POST') && url.pathname === '/api/view') {
      try {
        let input: unknown
        if (request.method === 'POST') {
          if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
            return json({ error: 'Use a JSON request.' }, 415)
          const body = await request.text()
          if (Buffer.byteLength(body) > VIEW_REQUEST_BYTES)
            return json({ error: 'The view preferences are too large.' }, 413)
          input = JSON.parse(body)
        } else
          input = {
            session: url.searchParams.get('session') ?? '',
            viewer: url.searchParams.get('viewer') ?? '',
            since: Number(url.searchParams.get('since') ?? 0),
            schema: url.searchParams.get('schema'),
            mode: url.searchParams.get('mode') ?? undefined,
            folds: (url.searchParams.get('folds') ?? '').split(',').filter(Boolean),
            earlier: (url.searchParams.get('earlier') ?? '').split(',').filter(Boolean),
            collapsed: (url.searchParams.get('collapsed') ?? '').split(',').filter(Boolean),
          }
        const mismatch = schemaMismatch(parseViewSchema(input), request.headers.has('sec-fetch-mode'))
        if (mismatch) return json(mismatch, 426)
        const requested = viewRequest(input)
        return json(
          clientSnapshot(
            await selectedView(
              requested.session,
              requested.since,
              requested.viewer,
              requested.preferences,
              requested.mode,
            ),
            requested.schema,
          ),
          200,
          { [VIEW_SCHEMA_HEADER]: String(requested.schema ?? 1) },
        )
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : 'The Inbox view could not be read.' }, 400)
      }
    }
    if (request.method === 'POST' && (url.pathname === '/api/press' || url.pathname === '/api/viewer')) {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
        return json({ error: 'Use a JSON request.' }, 415)
      const body = await request.text()
      if (Buffer.byteLength(body, 'utf8') > VIEW_REQUEST_BYTES) return json({ error: 'The reply is too long.' }, 413)
      try {
        const value = JSON.parse(body)
        return json(await (url.pathname === '/api/viewer' ? heartbeat(value) : submitPress(value)))
      } catch (error) {
        return json(
          { ok: false, id: '', state: 'failed', error: error instanceof Error ? error.message : 'The press failed.' },
          400,
        )
      }
    }
    if (request.method === 'GET' && url.pathname === '/api/receipt') {
      try {
        return json(await readReceipt(url.searchParams.get('id') ?? ''))
      } catch {
        return json(
          { ok: false, id: '', state: 'unconfirmed', error: 'The receipt could not be read. Your reply is kept.' },
          404,
        )
      }
    }
    if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405)
    let decodedPath: string
    try {
      decodedPath = decodeURIComponent(url.pathname)
    } catch {
      return json({ error: 'Invalid path.' }, 400)
    }
    const relative = url.pathname === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '')
    const file = resolve(dist, relative)
    if (!file.startsWith(dist + sep)) return json({ error: 'Not found.' }, 404)
    const asset = Bun.file(file)
    if (await asset.exists()) {
      return relative === 'index.html'
        ? new Response(asset, { headers: { 'cache-control': 'no-cache' } })
        : new Response(asset)
    }
    const index = Bun.file(resolve(dist, 'index.html'))
    if (await index.exists()) return new Response(index, { headers: { 'cache-control': 'no-cache' } })
    return new Response(webDistMissingMessage(origin, localOrigins.has(origin)), {
      status: 503,
      headers: {
        'cache-control': 'no-store',
        'content-type': 'text/plain; charset=utf-8',
        'x-content-type-options': 'nosniff',
        [HELPER_HEADER]: '1',
      },
    })
  },
})

console.log(`Inbox is listening at http://127.0.0.1:${server.port}`)
console.log(`Client origin: ${origin}`)
console.log(`App sources: ${appRoot}`)
console.log(`Web bundle: ${dist}`)
const initialDist = await webDistStatus(dist, appRoot)
if (initialDist.status === 'stale')
  console.warn(webDistStaleWarning(initialDist.newerFile, origin, localOrigins.has(origin)))
else if (initialDist.status === 'missing') console.warn(webDistMissingMessage(origin, localOrigins.has(origin)).trim())
