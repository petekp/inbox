import { createHash } from 'node:crypto'
import { json } from './access-routes'
import { downloadOf } from './artifacts'
import { filePressOf } from './local-actions'
import { besideFile, endPreview, openPreview, previewAt, type Preview } from './previews'
import { isUtf8 } from './preview-files'
import {
  framePage,
  optionPage,
  picturePage,
  TAB_SCRIPT,
  tabPage,
  tabProblemPage,
  textPage,
  withoutConnections,
} from './preview-html'

/**
 * Whether a page's script runs in a browser that lets it open a WebRTC connection, which no header closes there. Such a
 * script can send out what the page itself holds, and nothing of Inbox's.
 */
const RUNS_SCRIPTS_WHERE_WEBRTC_IS_OPEN = false
/** The oldest Chrome checked to refuse WebRTC for a page with `Connection-Allowlist`. */
const CHROME_THAT_CLOSES_WEBRTC = 159

const TAB = /^\/preview\/([a-f0-9]{64})(\/note|\/file)?$/
const FILE = /^\/api\/previews\/([a-f0-9]{64})\/(frame|option|files\/(.*))$/
const BESIDE_USES = new Set(['image', 'font', 'style', 'script', 'video', 'audio', 'track'])
const ENDED = 'This page has closed. Open it again from its row in Inbox.'
const BLOCKED = 'The browser did not open it. Allow pop-ups for Inbox, then try again.'
const TAB_ARRIVAL_MS = 5000
const OPENING_KEPT_MS = 60_000

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

/** Whether the browser that names itself `agent` runs a page's script, given the choice for one that leaves WebRTC open. */
export const runsScriptsIn = (agent: string, runsWhereOpen = RUNS_SCRIPTS_WHERE_WEBRTC_IS_OPEN) =>
  runsWhereOpen || Number(/\bChrome\/(\d+)/.exec(agent)?.[1] ?? 0) >= CHROME_THAT_CLOSES_WEBRTC

const runsScripts = (preview: Preview, request: Request) =>
  preview.isInApp || runsScriptsIn(request.headers.get('user-agent') ?? '')

/** Every answer that shows a file or part of one. A policy starts from nothing allowed, and `policy` adds to it. */
function answer(
  body: string | Buffer,
  {
    type = 'text/html; charset=utf-8',
    policy = 'sandbox',
    status = 200,
    headers = {},
  }: {
    type?: string
    policy?: string
    status?: number
    headers?: Record<string, string>
  } = {},
): Response {
  return new Response(typeof body === 'string' ? body : new Uint8Array(body), {
    status,
    headers: {
      'cache-control': 'no-store',
      'connection-allowlist': '(response-origin)',
      'content-security-policy': `default-src 'none'; base-uri 'none'; form-action 'none'; ${policy}`,
      'content-type': type,
      'permissions-policy':
        'accelerometer=(), camera=(), clipboard-read=(), clipboard-write=(), display-capture=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=(), web-share=()',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-dns-prefetch-control': 'off',
      ...headers,
    },
  })
}

const refused = () => answer(ENDED, { type: 'text/plain; charset=utf-8', status: 404 })

const tab = (body: string, policy: string, status = 200) =>
  answer(body, {
    status,
    policy: `script-src ${sha256(TAB_SCRIPT)}; style-src 'unsafe-inline'; frame-ancestors 'none'; ${policy}`,
    headers: { 'cross-origin-opener-policy': 'same-origin' },
  })
const problem = (title: string, words: string, status: number) => tab(tabProblemPage(title, words), '', status)

/** The name of the file a tab shows, or why it shows none. */
type TabResult = { name: string; error: string }
type Opening = {
  hasArrived: boolean
  arrived: Promise<void>
  arrive: () => void
  ended: Promise<TabResult>
  end: (result: TabResult) => void
}
/** What each tab a row opened came to, which the row then reports. */
const openings = new Map<string, Opening>()

function openingOf(id: string): Opening {
  const known = openings.get(id)
  if (known) return known
  let arrive = () => {}
  let end = (_result: TabResult) => {}
  const arrived = new Promise<void>(resolve => (arrive = resolve))
  const ended = new Promise<TabResult>(resolve => (end = resolve))
  const opening: Opening = { hasArrived: false, arrived, arrive, ended, end }
  openings.set(id, opening)
  setTimeout(() => openings.delete(id), OPENING_KEPT_MS).unref()
  return opening
}

const openingId = (key: unknown, opening: unknown) => `${String(key)}:${String(opening)}`

/** Whether the tab a press opened reached the helper, and why it could not show its file. */
export async function openedTab(value: unknown): Promise<TabResult> {
  const { key, opening: at } = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const opening = openingOf(openingId(key, at))
  await Promise.race([opening.arrived, Bun.sleep(TAB_ARRIVAL_MS)])
  return opening.hasArrived ? opening.ended : { name: '', error: BLOCKED }
}

async function openTab(url: URL): Promise<Response> {
  const { opening: at, ...press } = Object.fromEntries(url.searchParams)
  const opening = openingOf(openingId(press.key, at))
  opening.hasArrived = true
  opening.arrive()
  try {
    const { source, name } = await filePressOf(press)
    const preview = await openPreview(source, false)
    opening.end({ name, error: '' })
    if (preview.kind === 'other') {
      endPreview(preview.token)
      return downloadOf(preview)
    }
    const location = `/preview/${preview.token}`
    return new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store' } })
  } catch (error) {
    const words = error instanceof Error ? error.message : 'The file could not be opened.'
    opening.end({ name: '', error: words })
    return problem('Inbox can’t show this file', words, 400)
  }
}

function noteOf(preview: Preview, request: Request): string {
  const isScriptOff = preview.kind === 'page' && !preview.isComparison && !runsScripts(preview, request)
  const { leftOut } = preview
  return [
    isScriptOff ? 'Buttons on this page are off in this browser.' : '',
    leftOut > 0 ? `${leftOut === 1 ? '1 file was' : `${leftOut} files were`} too large or too many to show.` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** The routes that need a device's key: opening a file in a tab, the tab itself, and a PDF's bytes. */
export async function previewTabRoute(request: Request, origin: string): Promise<Response | null> {
  const url = new URL(request.url)
  if (request.method === 'GET' && url.pathname === '/preview/open') return openTab(url)
  const [, token = '', part] = TAB.exec(url.pathname) ?? []
  if (token === '') return null
  if (request.method === 'DELETE' && part === undefined) {
    endPreview(token)
    return json({ ok: true })
  }
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405)
  const preview = await previewAt(token)
  if (part === '/note') return json({ text: preview === null ? '' : noteOf(preview, request) })
  if (preview === null) return problem('This page has closed', 'Open it again from its row in Inbox.', 404)
  const isPdf = preview.kind === 'pdf'
  if (part === '/file') {
    if (!isPdf) return refused()
    return answer(preview.bytes, { type: 'application/pdf', policy: "frame-ancestors 'self'" })
  }
  const address = isPdf ? `/preview/${token}/file` : `/api/previews/${token}/files/`
  const frames = isPdf ? origin + address : `${origin}/api/previews/`
  return tab(
    tabPage({ title: preview.title, from: preview.from, address, isSealed: !isPdf }),
    `frame-src ${frames}; connect-src ${origin}/preview/${token} ${origin}/preview/${token}/note`,
  )
}

async function shownFile(preview: Preview, request: Request, origin: string): Promise<Response> {
  const own = `${origin}/api/previews/${preview.token}/files/`
  const inline = "style-src 'unsafe-inline'"
  if (preview.kind === 'picture')
    return answer(picturePage(preview.name), { policy: `sandbox; ${inline}; img-src ${own}` })
  if (preview.kind === 'text')
    return answer(textPage(preview.name, preview.bytes.toString('utf8')), { policy: `sandbox; ${inline}` })
  if (preview.kind !== 'page') return refused()
  if (preview.isComparison) {
    const script = /<script>([\s\S]*?)<\/script>/.exec(preview.bytes.toString('utf8'))?.[1] ?? ''
    const all = `${origin}/api/previews/`
    return answer(preview.bytes, {
      policy: `sandbox allow-scripts; script-src ${sha256(script)}; ${inline}; img-src ${all}; frame-src ${all}`,
    })
  }
  const canRun = runsScripts(preview, request)
  const scripts = canRun ? `sandbox allow-scripts; script-src 'unsafe-inline' ${own}` : 'sandbox'
  return answer(withoutConnections(preview.bytes, !canRun), {
    type: isUtf8(preview.bytes) ? 'text/html; charset=utf-8' : 'text/html',
    policy: `${scripts}; ${inline} ${own}; img-src ${own} data: blob:; font-src ${own} data:; media-src ${own} data: blob:`,
  })
}

function partOf(bytes: Buffer, type: string, request: Request, headers: Record<string, string>): Response {
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '')
  if (range === null) return answer(bytes, { type, headers: { ...headers, 'accept-ranges': 'bytes' } })
  const from = Number(range[1])
  const to = Math.min(range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1)
  if (from > to) return answer('', { status: 416, headers: { 'content-range': `bytes */${bytes.length}` } })
  return answer(bytes.subarray(from, to + 1), {
    type,
    status: 206,
    headers: { ...headers, 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${bytes.length}` },
  })
}

/**
 * The one address that needs no key: a file its row opened, and what that file shows, for as long as its token works.
 * A page answers only inside a frame, and a file beside it only as part of a page.
 */
export async function previewFileRoute(request: Request, origin: string): Promise<Response> {
  const [, token = '', part = '', written = ''] = FILE.exec(new URL(request.url).pathname) ?? []
  const preview = token === '' ? null : await previewAt(token)
  if (preview === null || request.method !== 'GET') return refused()
  const use = request.headers.get('sec-fetch-dest') ?? ''
  if (part.startsWith('files/') && written !== '') {
    if (!BESIDE_USES.has(use)) return refused()
    let path: string
    try {
      path = decodeURIComponent(written)
    } catch {
      return refused()
    }
    const file = await besideFile(preview, path)
    if (file === null) return refused()
    const isReadAcrossSeal = use === 'font' || use === 'script'
    return partOf(file.bytes, file.type, request, isReadAcrossSeal ? { 'access-control-allow-origin': '*' } : {})
  }
  if (use !== 'iframe') return refused()
  if (part === 'files/') return shownFile(preview, request, origin)
  const frames = `sandbox allow-scripts; style-src 'unsafe-inline'; frame-src ${origin}/api/previews/`
  if (part === 'frame') return answer(framePage('files/'), { policy: frames })
  if (preview.parent === null) return refused()
  return answer(optionPage(preview.name, 'files/', `../${preview.parent.token}/files/`), { policy: frames })
}
