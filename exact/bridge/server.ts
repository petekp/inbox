import { VIEW_REQUEST_BYTES } from '../view-limits'
import { COPY_REFUSED, HELPER_HEADER, VIEW_SCHEMA_HEADER } from '../wire-schema'
import { accessRoute, json, refusalResponse } from './access-routes'
import { artifactResponse } from './artifacts'
import { parseViewSchema, viewRequest } from './view-request'
import { helpView } from './help-view'
import { clientSnapshot, schemaMismatch } from './client-schema'
import { CopyRefusedError, prepareLocal } from './local-actions'
import { heartbeat } from './viewers'
import { webDistMissingMessage, webDistStaleWarning, webDistStatus } from './web-dist'
import { resolve, sep } from 'node:path'
import { submitPress, readReceipt } from './commands'
import { sessionDirectory, selectedView } from './catalog'
import { sentProjects } from './sent-projects'
import { checkCaller, entranceOf, ICON_PATH, isFromBrowser, isPreviewFile } from './caller'
import { pointPictureRoute } from './point-pictures'
import { projectIconRoute } from './space-icons'
import { openedTab, previewFileRoute, previewTabRoute, viewerFile } from './preview-routes'
import { localOrigins, origin, port } from './connection-settings'
import { appRoot, webDistRoot } from '../tools/paths'

const dist = resolve(process.env.INBOX_DIST ?? webDistRoot)

const server = Bun.serve({
  hostname: '127.0.0.1',
  port,
  maxRequestBodySize: VIEW_REQUEST_BYTES + 1024,
  // In seconds. The session list has taken 17 on a Mac whose cores were all busy.
  idleTimeout: 120,
  async fetch(request) {
    const entrance = entranceOf(request)
    const access = await accessRoute(request, entrance)
    if (access !== null) return access
    const caller = await checkCaller(request, entrance)
    if (!caller.ok) return refusalResponse(caller)
    if (isPreviewFile(request)) return previewFileRoute(request, caller.origin)
    const opener = { isInApp: !isFromBrowser(request), isPaired: caller.isPaired }
    const previewTab = await previewTabRoute(request, caller.origin, opener)
    if (previewTab !== null) return previewTab
    const pointPicture = await pointPictureRoute(request)
    if (pointPicture !== null) return pointPicture
    const projectIcon = projectIconRoute(request)
    if (projectIcon !== null) return projectIcon
    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname === '/assets/runtime-origin.json')
      return json({ origin: caller.origin })
    if (request.method === 'GET' && url.pathname.startsWith('/api/artifacts/'))
      return artifactResponse(url.pathname.slice('/api/artifacts/'.length))
    if (request.method === 'POST' && ['/api/local', '/api/opened', '/api/file'].includes(url.pathname)) {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
        return json({ error: 'Use a JSON request.' }, 415)
      try {
        const value: unknown = await request.json()
        if (url.pathname === '/api/file') return await viewerFile(value, request.signal)
        return json(await (url.pathname === '/api/opened' ? openedTab(value) : prepareLocal(value, opener)))
      } catch (error) {
        const isCopyRefused = error instanceof CopyRefusedError
        const words = error instanceof Error ? error.message : 'This action could not be prepared.'
        return json({ error: words, ...(isCopyRefused ? { code: COPY_REFUSED } : {}) }, 400)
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
            collapsed: (url.searchParams.get('collapsed') ?? '').split(',').filter(Boolean),
          }
        const mismatch = schemaMismatch(parseViewSchema(input), request.headers.has('sec-fetch-mode'))
        if (mismatch) return json(mismatch, 426)
        const requested = viewRequest(input)
        const view = await selectedView(
          requested.session,
          requested.since,
          requested.viewer,
          requested.preferences,
          requested.mode,
          requested.openRow,
        )
        const snapshot = clientSnapshot(view, requested.schema)
        const { knownProjects } = requested
        return json(
          knownProjects ? { ...snapshot, projects: sentProjects(view.projects, knownProjects) } : snapshot,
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
    if (url.pathname === ICON_PATH) return json({ error: 'Not found.' }, 404)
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
console.log('Open it on this Mac with: bun run open')
console.log('Pair a phone or another browser with: bun run pair')
console.log(`App sources: ${appRoot}`)
console.log(`Web bundle: ${dist}`)
const initialDist = await webDistStatus(dist, appRoot)
if (initialDist.status === 'stale')
  console.warn(webDistStaleWarning(initialDist.newerFile, origin, localOrigins.has(origin)))
else if (initialDist.status === 'missing') console.warn(webDistMissingMessage(origin, localOrigins.has(origin)).trim())
